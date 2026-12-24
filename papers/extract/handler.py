"""Runs when a file arrives in S3.

Step 1 only records the arrival, so the record isn't removed as an abandoned
upload. The file is marked `failed` until AI reading is added in step 2; "try
again" will then read it.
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
        _, user_id, file_id = unquote_plus(stored["key"]).split("/")
        print(json.dumps({"fileId": file_id, "arrived": arrived(user_id, file_id, stored["size"])}))


def arrived(user_id: str, file_id: str, size: int) -> bool:
    """False if this event was already handled, or the record was deleted."""
    try:
        table.update_item(
            Key={"userId": user_id, "fileId": file_id},
            UpdateExpression="SET #status = :failed, #error = :error, #size = :size REMOVE expiresAt",
            ConditionExpression="#status = :uploading",
            ExpressionAttributeNames={"#status": "status", "#error": "error", "#size": "size"},
            ExpressionAttributeValues={
                ":failed": "failed",
                ":error": "Reading files isn't available yet.",
                ":size": size,
                ":uploading": "uploading",
            },
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return False
        raise
    return True
