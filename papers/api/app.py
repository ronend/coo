"""The papers API. API Gateway has already checked the token."""

import json
import time
from typing import Annotated

from fastapi import APIRouter, Depends, FastAPI, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from mangum import Mangum
from starlette.exceptions import HTTPException

import filters
import store
from models import MAX_FILE_BYTES, MAX_FILES_PER_USER, Changes, NewFile, is_date


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        self.status, self.code, self.message = status, code, message


def error_response(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status)


app = FastAPI(openapi_url=None)
router = APIRouter(prefix="/api/papers")


@app.middleware("http")
async def log_request(request: Request, call_next):
    """Log ids, status and duration only. Never names, values, queries or links."""
    started = time.monotonic()
    entry = {"method": request.method}
    try:
        response = await call_next(request)
    except Exception as error:
        # The message can contain a user's data, so log only the type.
        entry["error"] = type(error).__name__
        response = error_response(500, "internal", "Something went wrong. Try again.")
    route = request.scope.get("route")
    entry |= {
        "route": getattr(route, "path", None),
        "fileId": request.scope.get("path_params", {}).get("file_id"),
        "status": response.status_code,
        "ms": round((time.monotonic() - started) * 1000),
    }
    print(json.dumps(entry))
    return response


@app.exception_handler(ApiError)
async def on_api_error(_: Request, error: ApiError):
    return error_response(error.status, error.code, error.message)


@app.exception_handler(RequestValidationError)
async def on_invalid(_: Request, error: RequestValidationError):
    first = error.errors()[0]
    where = ".".join(str(part) for part in first["loc"][1:])
    return error_response(400, "invalid", f"{where}: {first['msg']}" if where else first["msg"])


@app.exception_handler(HTTPException)
async def on_http_error(_: Request, error: HTTPException):
    code = {404: "not_found", 405: "method_not_allowed"}.get(error.status_code, "invalid")
    return error_response(error.status_code, code, str(error.detail))


def current_user(request: Request) -> str:
    event = request.scope["aws.event"]
    return event["requestContext"]["authorizer"]["jwt"]["claims"]["sub"]


User = Annotated[str, Depends(current_user)]


def find(user_id: str, file_id: str) -> dict:
    record = store.get_file(user_id, file_id)
    if not record:
        raise ApiError(404, "not_found", "File not found.")
    return record


def public(record: dict) -> dict:
    return {k: v for k, v in record.items() if k not in ("userId", "expiresAt", "processingAt")}


@router.post("/files", status_code=201)
def start_upload(body: NewFile, user: User):
    if body.size > MAX_FILE_BYTES:
        raise ApiError(413, "too_large", "Files can be up to 20 MB.")
    if store.count_files(user) >= MAX_FILES_PER_USER:
        raise ApiError(409, "too_many_files", f"You can store up to {MAX_FILES_PER_USER} files.")
    record = store.create_file(
        user, body.name or body.fileName[:200], body.fileName, body.contentType, body.size
    )
    return {"file": public(record), "upload": store.upload_link(record)}


@router.get("/files")
def list_files(user: User, q: str = "", filter: Annotated[list[str], Query()] = []):
    try:
        wanted = [filters.parse(text) for text in filter]
    except filters.BadFilter as error:
        raise ApiError(400, "invalid_filter", str(error))
    records = store.list_files(user)
    found = [
        r for r in records
        if filters.matches_text(r, q.strip()) and all(filters.matches(r, *w) for w in wanted)
    ]
    return {
        "files": [{k: v for k, v in public(r).items() if k != "fields"} for r in found],
        "filters": filters.choices(records),
    }


@router.get("/files/{file_id}")
def get_file(file_id: str, user: User):
    return public(find(user, file_id))


@router.patch("/files/{file_id}")
def correct_file(file_id: str, body: Changes, user: User):
    record = find(user, file_id)
    changes = body.model_dump(exclude_unset=True)
    # The name is the user's own, so it can change at any time.
    if record["status"] != "ready" and changes.keys() - {"name"}:
        raise ApiError(409, "wrong_status", "Details can be corrected once the file has been read.")
    if "fields" in changes:
        changes["fields"] = corrected(record["fields"], changes["fields"])
    if not changes:
        return public(record)
    try:
        return public(store.save_changes(record, changes))
    except store.Conflict:
        raise ApiError(409, "changed", "The file was changed elsewhere. Reload and try again.")


def corrected(fields: list[dict], values: dict[str, str]) -> list[dict]:
    if values.keys() - {f["key"] for f in fields}:
        raise ApiError(400, "unknown_field", "Only existing fields can be corrected.")
    result = []
    for field in fields:
        value = values.get(field["key"])
        if value is None:
            result.append(field)
        elif value:
            if field["type"] == "date" and not is_date(value):
                raise ApiError(400, "invalid_date", f"{field['label']} must be a real date, as YYYY-MM-DD.")
            edited = field["edited"] or value != field["value"]
            result.append(field | {"value": value, "edited": edited, "check": False})
    return result


@router.get("/files/{file_id}/download")
def download(file_id: str, user: User, inline: bool = False):
    record = find(user, file_id)
    if record["status"] == "uploading":
        raise ApiError(409, "wrong_status", "The file hasn't finished uploading.")
    return {"url": store.download_link(record, inline)}


@router.delete("/files/{file_id}", status_code=204)
def delete(file_id: str, user: User):
    find(user, file_id)
    store.delete_file(user, file_id)
    return Response(status_code=204)


app.include_router(router)
handler = Mangum(app, lifespan="off")
