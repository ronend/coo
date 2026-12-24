"""Runs when a file arrives in S3.

Step 1 only records the arrival, so the document isn't removed as an abandoned
upload. Once all its files are here it is marked `failed`, until AI reading is
added in step 2; "try again" will then read it.
"""

import json
import os
from urllib.parse import unquote_plus

import boto3
from botocore.exceptions import ClientError

table = boto3.resource(
    "dynamodb", region_name=os.environ.get("AWS_REGION", "us-east-1")
).Table(os.environ["FILES_TABLE"])


def handler(event, _context):
    for record in event["Records"]:
        stored = record["s3"]["object"]
        _, user_id, document_id, file_id = unquote_plus(stored["key"]).split("/")
        complete = arrived(user_id, document_id, file_id, stored["size"])
        print(json.dumps({"documentId": document_id, "fileId": file_id, "complete": complete}))


def arrived(user_id: str, document_id: str, file_id: str, size: int) -> bool:
    """Record one file. True for the call that completes a new document, and only that one."""
    document = _update(
        user_id, document_id,
        UpdateExpression="SET #files.#id.arrived = :yes, #files.#id.#size = :size REMOVE expiresAt",
        ConditionExpression="attribute_exists(#files.#id)",
        ExpressionAttributeNames={"#files": "files", "#id": file_id, "#size": "size"},
        ExpressionAttributeValues={":yes": True, ":size": size},
    )
    if not document or not all(f["arrived"] for f in document["files"].values()):
        return False
    return _update(
        user_id, document_id,
        UpdateExpression="SET #status = :failed, #error = :error",
        ConditionExpression="#status = :uploading",
        ExpressionAttributeNames={"#status": "status", "#error": "error"},
        ExpressionAttributeValues={
            ":failed": "failed",
            ":error": "Reading documents isn't available yet.",
            ":uploading": "uploading",
        },
    ) is not None


def _update(user_id: str, document_id: str, **update) -> dict | None:
    """The updated record, or None if the condition wasn't met."""
    try:
        return table.update_item(
            Key={"userId": user_id, "fileId": document_id}, ReturnValues="ALL_NEW", **update
        )["Attributes"]
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return None
        raise
