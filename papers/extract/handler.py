"""Reads a document with AI.

Runs when a file arrives in S3, and when the API asks for a document to be read
again. A document is read when all its files are here and they aren't the ones
that were read last, so a repeated event does nothing. Nothing is sent to the
model unless the user asked for the document to be read, and then only the types
of files in `prepare.SIGNATURES`. A document without any is ready as it is.
"""

import json
import os
import secrets
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import unquote_plus

import anthropic
import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

import prompt
from prepare import SIGNATURES, Unreadable, prepare
from schema import clean_fields, keep_edited, match_subject, subject_key, take_dates

REGION = os.environ.get("AWS_REGION", "us-east-1")
BUCKET = os.environ["FILES_BUCKET"]
ABANDONED_AFTER = timedelta(hours=1)  # the same as in the API

table = boto3.resource("dynamodb", region_name=REGION).Table(os.environ["FILES_TABLE"])
s3 = boto3.client("s3", region_name=REGION)


def handler(event, _context):
    if "documentId" in event:
        read(event["userId"], event["documentId"])
        return
    for record in event["Records"]:
        stored = record["s3"]["object"]
        _, user_id, document_id, file_id = unquote_plus(stored["key"]).split("/")
        if arrived(user_id, document_id, file_id, stored["size"]):
            read(user_id, document_id)


def arrived(user_id: str, document_id: str, file_id: str, size: int) -> bool:
    """Record that a file is here. False if it was removed in the meantime."""
    return _update(
        user_id, document_id,
        UpdateExpression="SET #files.#id.arrived = :yes, #files.#id.#size = :size REMOVE expiresAt",
        ConditionExpression="attribute_exists(#files.#id)",
        ExpressionAttributeNames={"#files": "files", "#id": file_id, "#size": "size"},
        ExpressionAttributeValues={":yes": True, ":size": size},
    )


def read(user_id: str, document_id: str) -> None:
    document = claim(user_id, document_id)
    if not document:
        return
    started = time.monotonic()
    log = {"documentId": document_id}
    try:
        result = extract(document, log)
    except (Unreadable, prompt.NotRead) as error:
        result = {"status": "failed", "error": str(error)}
    except (anthropic.NotFoundError, anthropic.PermissionDeniedError) as error:
        log["reason"] = type(error).__name__
        result = {"status": "failed", "error": "AI reading isn't set up yet."}
    except anthropic.BadRequestError as error:
        log["reason"] = type(error).__name__
        result = {"status": "failed", "error": "The AI couldn't read this document."}
    except anthropic.APIError as error:
        log["reason"] = type(error).__name__
        result = {"status": "failed", "error": "The AI is busy. Try again in a few minutes."}
    except Exception as error:
        # The message can contain a user's data, so log only the type.
        log["reason"] = type(error).__name__
        result = {"status": "failed", "error": "Something went wrong while reading. Try again."}
    saved = save(document, result)
    ms = round((time.monotonic() - started) * 1000)
    print(json.dumps(log | {"status": result["status"], "saved": saved, "ms": ms}))


def claim(user_id: str, document_id: str) -> dict | None:
    """The document, if it is this call's to read."""
    for _ in range(5):
        document = table.get_item(
            Key={"userId": user_id, "fileId": document_id}, ConsistentRead=True
        ).get("Item")
        files = _files(document) if document else []
        ids = sorted(f["fileId"] for f in files if f["contentType"] in SIGNATURES)
        if not files or not all(f["arrived"] for f in files) or document.get("readFiles") == ids:
            return None
        if not ids or not document.get("readWithAi", True):
            if _finish_unread(document):
                return None
            continue
        read_id = secrets.token_urlsafe(8)
        if _update(
            user_id, document_id,
            UpdateExpression="SET #status = :processing, #error = :none, processingAt = :now, "
                             "readFiles = :ids, readId = :read",
            # If a file came or went, or a field changed, since then, look again.
            ConditionExpression="#files = :files AND #fields = :fields "
                                "AND (attribute_not_exists(readFiles) OR readFiles <> :ids)",
            ExpressionAttributeNames={
                "#status": "status", "#error": "error", "#files": "files", "#fields": "fields",
            },
            ExpressionAttributeValues={
                ":processing": "processing", ":none": None, ":now": _iso(datetime.now(timezone.utc)),
                ":ids": ids, ":read": read_id, ":files": document["files"],
                ":fields": document["fields"],
            },
        ):
            return document | {"readId": read_id}
    return None


def _finish_unread(document: dict) -> bool:
    """Mark a document that isn't to be read as ready. False if it changed in the meantime."""
    status = document["status"]
    if status != "uploading" and (status != "processing" or "readId" in document):
        return True  # settled, or an earlier reading is still going and will settle it
    return _update(
        document["userId"], document["fileId"],
        UpdateExpression="SET #status = :ready, #error = :none",
        # If a file was added, or the user asked for it to be read, look again.
        ConditionExpression="#files = :files AND #status = :status AND "
                            + ("readWithAi = :wanted" if "readWithAi" in document else "attribute_not_exists(readWithAi)"),
        ExpressionAttributeNames={"#status": "status", "#error": "error", "#files": "files"},
        ExpressionAttributeValues={
            ":ready": "ready", ":none": None, ":files": document["files"], ":status": status,
        } | ({":wanted": document["readWithAi"]} if "readWithAi" in document else {}),
    )


def extract(document: dict, log: dict) -> dict:
    """Read the document. Returns the attributes to save."""
    files = _files(document)
    prepared = prepare(
        (f["label"], f["contentType"], _bytes(document, f["fileId"]) if f["contentType"] in SIGNATURES else None)
        for f in files)
    known = subjects(document["userId"])
    answer, usage = prompt.ask(prepared.content, known[:200])
    log |= {"inputTokens": usage.input_tokens, "outputTokens": usage.output_tokens}
    found = json.loads(answer)
    return {
        "status": "ready",
        "error": None,
        "secondaryName": found["secondary_name"].strip()[:200],
        "docType": found["doc_type"],
        "subject": match_subject(found["subject"], known),
        "description": found["description"].strip()[:1000],
        **take_dates(found, document["fields"]),
        "fields": keep_edited(clean_fields(found["fields"], prepared.texts), document["fields"]),
        "extraction": {
            "model": prompt.MODEL,
            "at": _iso(datetime.now(timezone.utc)),
            "pages": prepared.pages,
            "pagesRead": len(prepared.texts),
            "inputTokens": usage.input_tokens,
            "outputTokens": usage.output_tokens,
        },
    }


def subjects(user_id: str) -> list[str]:
    """The subjects the user already has."""
    names, start = {}, {}
    while True:
        page = table.query(
            KeyConditionExpression=Key("userId").eq(user_id), ProjectionExpression="subject", **start)
        for item in page["Items"]:
            if item.get("subject"):
                names.setdefault(subject_key(item["subject"]), item["subject"])
        if "LastEvaluatedKey" not in page:
            return sorted(names.values())
        start = {"ExclusiveStartKey": page["LastEvaluatedKey"]}


def save(document: dict, result: dict) -> bool:
    """Save the result, unless the document was deleted or is being read again."""
    key = {"userId": document["userId"], "fileId": document["fileId"]}
    for _ in range(5):
        # The user can change properties while the document is being read. Keep those.
        latest = table.get_item(Key=key, ConsistentRead=True).get("Item", {})
        corrected = latest.get("corrected", [])
        kept = {k: v for k, v in result.items() if k not in corrected}
        if latest.get("readId") != document["readId"]:
            return False
        if _update(
            document["userId"], document["fileId"],
            UpdateExpression="SET " + ", ".join(f"#{k} = :{k}" for k in kept),
            ConditionExpression="readId = :read AND "
                                + ("corrected = :corrected" if corrected else "attribute_not_exists(corrected)"),
            ExpressionAttributeNames={f"#{k}": k for k in kept},
            ExpressionAttributeValues={f":{k}": v for k, v in kept.items()} | {":read": document["readId"]}
                                      | ({":corrected": corrected} if corrected else {}),
        ):
            return True
    return False


def _files(document: dict) -> list[dict]:
    """The document's files in order, without uploads that were abandoned."""
    recent = _iso(datetime.now(timezone.utc) - ABANDONED_AFTER)
    files = [{"fileId": file_id, **file} for file_id, file in document["files"].items()]
    return sorted((f for f in files if f["arrived"] or f["addedAt"] > recent), key=lambda f: f["position"])


def _bytes(document: dict, file_id: str) -> bytes:
    key = f"files/{document['userId']}/{document['fileId']}"
    # Documents from before several files were possible have one file, at the document's own key.
    key = key if file_id == "original" else f"{key}/{file_id}"
    return s3.get_object(Bucket=BUCKET, Key=key)["Body"].read()


def _iso(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def _update(user_id: str, document_id: str, **update) -> bool:
    """False if the condition wasn't met."""
    try:
        table.update_item(Key={"userId": user_id, "fileId": document_id}, **update)
        return True
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return False
        raise
