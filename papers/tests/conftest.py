import json
import os

os.environ.update(
    AWS_ACCESS_KEY_ID="test", AWS_SECRET_ACCESS_KEY="test", AWS_SESSION_TOKEN="test",
    AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1",
    FILES_TABLE="papers-test", FILES_BUCKET="papers-files-test",
)
os.environ.pop("AWS_PROFILE", None)

import boto3
import pytest
from moto import mock_aws


@pytest.fixture(autouse=True)
def aws():
    with mock_aws():
        boto3.client("dynamodb").create_table(
            TableName="papers-test",
            BillingMode="PAY_PER_REQUEST",
            AttributeDefinitions=[
                {"AttributeName": "userId", "AttributeType": "S"},
                {"AttributeName": "fileId", "AttributeType": "S"},
            ],
            KeySchema=[
                {"AttributeName": "userId", "KeyType": "HASH"},
                {"AttributeName": "fileId", "KeyType": "RANGE"},
            ],
        )
        boto3.client("s3").create_bucket(Bucket="papers-files-test")
        yield


@pytest.fixture
def call():
    """Call the Lambda with the event API Gateway sends after checking a token."""
    from app import handler

    def send(method, path, body=None, query="", user="alex"):
        response = handler(
            {
                "version": "2.0",
                "routeKey": "ANY /api/papers/{proxy+}",
                "rawPath": f"/api/papers{path}",
                "rawQueryString": query,
                "headers": {"content-type": "application/json", "host": "test"},
                "requestContext": {
                    "http": {"method": method, "path": f"/api/papers{path}", "sourceIp": "127.0.0.1"},
                    "authorizer": {"jwt": {"claims": {"sub": user}, "scopes": ["openid"]}},
                    "stage": "$default",
                },
                "body": json.dumps(body) if body is not None else None,
                "isBase64Encoded": False,
            },
            None,
        )
        text = response.get("body")
        return response["statusCode"], json.loads(text) if text else None

    return send


@pytest.fixture
def add():
    """Store a document that has already been read, as step 2 will."""
    import store

    def save(user="alex", name="Alex passport", fields=(), **values):
        new = {"fileName": "scan.pdf", "contentType": "application/pdf", "size": 10, "label": ""}
        document_id = store.create_document(user, name, [new])["documentId"]
        item = store.table.get_item(Key={"userId": user, "fileId": document_id})["Item"]
        item.pop("expiresAt")
        for file in item["files"].values():
            file["arrived"] = True
        item |= {"status": "ready", "fields": list(fields), **values}
        store.table.put_item(Item=item)
        return document_id

    return save


def field(key, value, type="text", sensitive=False, **values):
    return {
        "key": key, "label": key.replace("_", " "), "value": value, "type": type,
        "sensitive": sensitive, "page": 1, "check": False, "edited": False, **values,
    }
