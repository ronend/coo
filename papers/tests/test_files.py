import base64
import json
from datetime import datetime, timedelta, timezone

import boto3
import pytest

import handler as extract
import store

NEW = {"name": "Alex passport", "fileName": "scan.pdf", "contentType": "application/pdf", "size": 10}


def arrive(file_id, user="alex", body=b"%PDF-1.7 ok"):
    key = f"files/{user}/{file_id}"
    boto3.client("s3").put_object(Bucket="papers-files-test", Key=key, Body=body)
    extract.handler({"Records": [{"s3": {"object": {"key": key, "size": len(body)}}}]}, None)


def test_upload_link_fixes_key_type_and_size(call):
    status, body = call("POST", "/files", NEW)
    assert status == 201
    assert body["file"]["status"] == "uploading"
    assert "userId" not in body["file"] and "expiresAt" not in body["file"]
    assert body["upload"]["url"].startswith("https://papers-files-test.s3.us-east-1.amazonaws.com")

    policy = json.loads(base64.b64decode(body["upload"]["fields"]["policy"]))
    assert ["content-length-range", 1, 20 * 1024 * 1024] in policy["conditions"]
    assert {"Content-Type": "application/pdf"} in policy["conditions"]
    assert {"key": f"files/alex/{body['file']['fileId']}"} in policy["conditions"]
    expires = datetime.fromisoformat(policy["expiration"])
    assert expires - datetime.now(timezone.utc) <= timedelta(minutes=5)


def test_empty_name_becomes_the_file_name(call):
    _, body = call("POST", "/files", NEW | {"name": " "})
    assert body["file"]["name"] == "scan.pdf"


@pytest.mark.parametrize("change, status", [
    ({"size": 20 * 1024 * 1024}, 201),
    ({"size": 20 * 1024 * 1024 + 1}, 413),
    ({"size": 0}, 400),
    ({"contentType": "image/tiff"}, 400),
    ({"fileName": ""}, 400),
    ({"extra": "x"}, 400),
])
def test_upload_rules(call, change, status):
    got, body = call("POST", "/files", NEW | change)
    assert got == status
    if status != 201:
        assert set(body["error"]) == {"code", "message"}


def test_file_limit_per_user(call, monkeypatch):
    monkeypatch.setattr("app.MAX_FILES_PER_USER", 1)
    assert call("POST", "/files", NEW)[0] == 201
    assert call("POST", "/files", NEW)[0] == 409
    assert call("POST", "/files", NEW, user="sam")[0] == 201


def test_arrival_keeps_the_record_and_happens_once(call):
    file_id = call("POST", "/files", NEW)[1]["file"]["fileId"]
    assert call("GET", f"/files/{file_id}/download")[0] == 409
    assert "expiresAt" in store.get_file("alex", file_id)

    arrive(file_id)
    record = store.get_file("alex", file_id)
    assert "expiresAt" not in record
    assert (record["status"], record["size"]) == ("failed", 11)
    assert extract.arrived("alex", file_id, 11) is False


def test_arrival_doesnt_bring_back_a_deleted_file(call):
    file_id = call("POST", "/files", NEW)[1]["file"]["fileId"]
    assert call("DELETE", f"/files/{file_id}")[0] == 204
    assert extract.arrived("alex", file_id, 11) is False
    assert store.get_file("alex", file_id) is None


def test_download_link(call):
    file_id = call("POST", "/files", NEW | {"fileName": 'a "b" é.pdf'})[1]["file"]["fileId"]
    arrive(file_id)
    url = call("GET", f"/files/{file_id}/download")[1]["url"]
    assert url.startswith("https://papers-files-test.s3.us-east-1.amazonaws.com/files/alex/")
    assert "X-Amz-Expires=300" in url
    assert "attachment" in url and "response-content-type=application%2Fpdf" in url
    assert "inline" in call("GET", f"/files/{file_id}/download", query="inline=true")[1]["url"]


def test_delete_removes_file_and_record(call):
    file_id = call("POST", "/files", NEW)[1]["file"]["fileId"]
    arrive(file_id)
    assert call("DELETE", f"/files/{file_id}")[0] == 204
    assert call("GET", f"/files/{file_id}")[0] == 404
    assert "Contents" not in boto3.client("s3").list_objects_v2(Bucket="papers-files-test")


@pytest.mark.parametrize("method, path, body", [
    ("GET", "", None), ("PATCH", "", {"name": "x"}), ("DELETE", "", None), ("GET", "/download", None),
])
def test_another_users_file_is_not_found(call, add, method, path, body):
    file_id = add(user="alex")
    assert call(method, f"/files/{file_id}{path}", body, user="sam")[0] == 404
    assert call("GET", "/files", user="sam")[1]["files"] == []
    assert call("GET", f"/files/{file_id}")[1]["name"] == "Alex passport"


def test_stuck_file_is_reported_as_failed(call, add):
    old, recent = "2020-01-01T00:00:00Z", store._iso(datetime.now(timezone.utc))
    stuck = add(status="processing", processingAt=old)
    busy = add(status="processing", processingAt=recent)
    assert call("GET", f"/files/{stuck}")[1]["status"] == "failed"
    assert call("GET", f"/files/{busy}")[1]["status"] == "processing"


def test_unknown_route_uses_the_error_format(call):
    status, body = call("GET", "/nothing")
    assert (status, body["error"]["code"]) == (404, "not_found")


def test_logs_leave_out_private_data(call, add, capsys, monkeypatch):
    file_id = add(name="Secret name")
    call("GET", "/files", query="q=private-search")
    call("GET", f"/files/{file_id}/download")

    def broken(*_):
        raise RuntimeError("Secret name")

    monkeypatch.setattr(store, "list_files", broken)
    status, body = call("GET", "/files")
    assert (status, body["error"]["code"]) == (500, "internal")
    logs = capsys.readouterr().out
    assert file_id in logs and "RuntimeError" in logs
    for private in ("Secret", "private-search", "X-Amz"):
        assert private not in logs
