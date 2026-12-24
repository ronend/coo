"""Records in DynamoDB and files in S3."""

import os
import secrets
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from urllib.parse import quote

import boto3
from boto3.dynamodb.conditions import Attr, Key
from botocore.config import Config
from botocore.exceptions import ClientError

from models import MAX_FILE_BYTES

LINK_SECONDS = 300
UPLOAD_EXPIRES = timedelta(days=1)
STUCK_AFTER = timedelta(minutes=10)
REGION = os.environ.get("AWS_REGION", "us-east-1")

table = boto3.resource("dynamodb", region_name=REGION).Table(os.environ["FILES_TABLE"])
# The regional address, so links match the one the UI's content policy allows.
s3 = boto3.client(
    "s3",
    region_name=REGION,
    endpoint_url=f"https://s3.{REGION}.amazonaws.com",
    config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}),
)
BUCKET = os.environ["FILES_BUCKET"]


class Conflict(Exception):
    """The record changed, or was deleted, since it was read."""


def _key(user_id: str, file_id: str) -> str:
    return f"files/{user_id}/{file_id}"


def _iso(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def _load(item: dict) -> dict:
    """A stored item as plain JSON values, with stuck files reported as failed."""

    def plain(value):
        if isinstance(value, Decimal):
            return int(value)
        if isinstance(value, dict):
            return {k: plain(v) for k, v in value.items()}
        if isinstance(value, list):
            return [plain(v) for v in value]
        return value

    record = plain(item)
    started = record.get("processingAt")
    if record["status"] == "processing" and started:
        if started < _iso(datetime.now(timezone.utc) - STUCK_AFTER):
            record |= {"status": "failed", "error": "Reading took too long. Try again."}
    return record


def list_files(user_id: str) -> list[dict]:
    items, start = [], {}
    while True:
        page = table.query(KeyConditionExpression=Key("userId").eq(user_id), **start)
        items += page["Items"]
        if "LastEvaluatedKey" not in page:
            break
        start = {"ExclusiveStartKey": page["LastEvaluatedKey"]}
    return sorted(map(_load, items), key=lambda r: r["createdAt"], reverse=True)


def count_files(user_id: str) -> int:
    return len(list_files(user_id))


def get_file(user_id: str, file_id: str) -> dict | None:
    item = table.get_item(Key={"userId": user_id, "fileId": file_id}).get("Item")
    return _load(item) if item else None


def create_file(user_id: str, name: str, file_name: str, content_type: str, size: int) -> dict:
    now = datetime.now(timezone.utc)
    record = {
        "userId": user_id,
        "fileId": f"f_{secrets.token_urlsafe(16)}",
        "name": name,
        "secondaryName": None,
        "originalFileName": file_name,
        "contentType": content_type,
        "size": size,
        "createdAt": _iso(now),
        "status": "uploading",
        "error": None,
        "docType": None,
        "summary": None,
        "fields": [],
        "extraction": None,
        # Removed by DynamoDB if the file never arrives; cleared when it does.
        "expiresAt": int((now + UPLOAD_EXPIRES).timestamp()),
    }
    table.put_item(Item=record)
    return record


def save_changes(before: dict, changes: dict) -> dict:
    """Update a record, unless its details changed, or it was deleted, since it was read."""
    unchanged = Attr("fileId").exists()
    if changes.keys() - {"name"}:
        unchanged = Attr("status").eq("ready") & Attr("fields").eq(before["fields"])
    names = {f"#{k}": k for k in changes}
    try:
        result = table.update_item(
            Key={"userId": before["userId"], "fileId": before["fileId"]},
            UpdateExpression="SET " + ", ".join(f"#{k} = :{k}" for k in changes),
            ConditionExpression=unchanged,
            ExpressionAttributeNames=names,
            ExpressionAttributeValues={f":{k}": v for k, v in changes.items()},
            ReturnValues="ALL_NEW",
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise Conflict from error
        raise
    return _load(result["Attributes"])


def delete_file(user_id: str, file_id: str) -> None:
    # The file goes first: if this stops halfway, the record is still there to retry.
    s3.delete_object(Bucket=BUCKET, Key=_key(user_id, file_id))
    table.delete_item(Key={"userId": user_id, "fileId": file_id})


def upload_link(record: dict) -> dict:
    """A form post that S3 accepts only for this key, this type and up to 20 MB."""
    content_type = {"Content-Type": record["contentType"]}
    return s3.generate_presigned_post(
        BUCKET,
        _key(record["userId"], record["fileId"]),
        Fields=content_type,
        Conditions=[content_type, ["content-length-range", 1, MAX_FILE_BYTES]],
        ExpiresIn=LINK_SECONDS,
    )


def download_link(record: dict, inline: bool) -> str:
    kind = "inline" if inline else "attachment"
    return s3.generate_presigned_url(
        "get_object",
        Params={
            "Bucket": BUCKET,
            "Key": _key(record["userId"], record["fileId"]),
            "ResponseContentType": record["contentType"],
            "ResponseContentDisposition": f"{kind}; filename*=UTF-8''{quote(record['originalFileName'], safe='')}",
        },
        ExpiresIn=LINK_SECONDS,
    )
