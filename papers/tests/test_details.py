import pytest

import store
from conftest import field

PASSPORT = [
    field("document_number", "X1234567", sensitive=True),
    field("expiry_date", "2030-12-01", "date", check=True),
    field("issuer", "US Department of State"),
]


def names(call, query):
    status, body = call("GET", "/documents", query=query)
    assert status == 200
    return {f["name"] for f in body["documents"]}


@pytest.fixture
def library(add):
    add(name="Passport", docType="passport", secondaryName="US passport, Alex Doe", fields=PASSPORT,
        expiryDate="2030-12-01", createdAt="2026-01-05T10:00:00Z")
    add(name="Car", docType="bank_statement", description="A Honda loan.",
        fields=[field("total_amount", "$1,234.50", "number"), field("note", "a:b:c")],
        createdAt="2026-02-05T10:00:00Z")


@pytest.mark.parametrize("query, expected", [
    ("", {"Passport", "Car"}),
    ("q=HONDA", {"Car"}),
    ("q=alex+doe", {"Passport"}),
    ("q=bank+statement", {"Car"}),
    ("q=department", {"Passport"}),
    ("q=X1234567", set()),
    ("filter=document_number:eq:X1234567", set()),
    ("filter=doc_type:eq:passport", {"Passport"}),
    ("filter=issuer:contains:state", {"Passport"}),
    ("filter=issuer:contains:state&filter=expiry_date:lt:2027-06-01", set()),
    ("filter=issuer:contains:state&filter=expiry_date:gt:2027-06-01", {"Passport"}),
    ("filter=total_amount:gt:999", {"Car"}),
    ("filter=total_amount:eq:1234.5", {"Car"}),
    ("filter=note:eq:a:b:c", {"Car"}),
    ("filter=created_at:eq:2026-02-05", {"Car"}),
    ("filter=created_at:lt:2026-02-01", {"Passport"}),
    ("filter=content_type:contains:pdf", {"Passport", "Car"}),
    ("filter=missing:eq:x", set()),
])
def test_filtering(call, library, query, expected):
    assert names(call, query) == expected


@pytest.mark.parametrize("bad", ["issuer", "issuer:like:x", "issuer:eq:", ":eq:x"])
def test_bad_filter(call, bad):
    assert call("GET", "/documents", query=f"filter={bad}")[0] == 400


def test_list_shape(call, library):
    _, body = call("GET", "/documents", query="q=honda")
    assert "fields" not in body["documents"][0]
    assert body["filters"] == {
        "docTypes": ["bank_statement", "passport"],
        "tags": [],
        "fieldKeys": ["expiry_date", "issuer", "note", "total_amount"],
    }
    assert [f["name"] for f in call("GET", "/documents")[1]["documents"]] == ["Car", "Passport"]


def test_correct_a_value_and_find_it(call, add):
    document_id = add(fields=PASSPORT)
    status, body = call("PATCH", f"/documents/{document_id}", {
        "name": "New name", "docType": "visa",
        "expiryDate": "2031-01-02", "fields": {"issuer": "", "document_number": "Y1"},
    })
    assert status == 200
    assert (body["name"], body["docType"]) == ("New name", "visa")
    fields = {f["key"]: f for f in body["fields"]}
    assert set(fields) == {"document_number"}
    assert fields["document_number"]["edited"]
    assert body["expiryDate"] == "2031-01-02"
    assert names(call, "filter=expiry_date:eq:2031-01-02") == {"New name"}


def test_saving_unchanged_only_clears_the_check(call, add):
    document_id = add(fields=[field("date_of_birth", "2001-12-01", "date", check=True)])
    _, body = call("PATCH", f"/documents/{document_id}", {"fields": {"date_of_birth": "2001-12-01"}})
    assert (body["fields"][0]["check"], body["fields"][0]["edited"]) == (False, False)


@pytest.mark.parametrize("change", [
    {"name": ""}, {"name": None}, {"docType": "spaceship"}, {"status": "ready"},
    {"fields": {"expiry_date": "2030-12-02"}}, {"fields": {"date_of_birth": "2030-02-30"}},
    {"expiryDate": "2030-02-30"}, {"issueDate": "20301201"}, {"state": "lost"}, {"tag": "x" * 51},
    {"fields": {"new_key": "x"}}, {"fields": {"issuer": "x" * 501}},
])
def test_invalid_corrections_change_nothing(call, add, change):
    document_id = add(fields=[*PASSPORT, field("date_of_birth", "2001-12-01", "date")])
    before = call("GET", f"/documents/{document_id}")[1]
    assert call("PATCH", f"/documents/{document_id}", change)[0] == 400
    assert call("GET", f"/documents/{document_id}")[1] == before


@pytest.mark.parametrize("status", ["uploading", "processing", "failed", "ready"])
def test_any_document_can_be_renamed(call, add, status):
    document_id = add(status=status, error="why")
    code, body = call("PATCH", f"/documents/{document_id}", {"name": "New name"})
    assert (code, body["name"], body["status"], body["error"]) == (200, "New name", status, "why")


@pytest.mark.parametrize("change", [
    {"fields": {}}, {"name": "x", "fields": {}},
])
def test_values_need_a_document_that_was_read(call, add, change):
    document_id = add(status="failed")
    assert call("PATCH", f"/documents/{document_id}", change)[0] == 409
    assert call("GET", f"/documents/{document_id}")[1]["name"] == "Alex passport"


def test_renaming_doesnt_bring_back_a_deleted_document(call, add):
    before = store.get_document("alex", add())
    store.delete_document(before)
    with pytest.raises(store.Conflict):
        store.save_changes(before, {"name": "x"})
    assert store.list_documents("alex") == []


def test_a_change_made_elsewhere_is_not_overwritten(call, add):
    before = store.get_document("alex", add(fields=PASSPORT))
    store.save_changes(before, {"fields": PASSPORT[:1]})
    with pytest.raises(store.Conflict):
        store.save_changes(before, {"fields": PASSPORT})


# --- Properties every document has ---

PROPERTIES = {
    "name": "Title", "description": "What it is", "docType": "visa", "issueDate": "2026-01-02",
    "expiryDate": "2027-01-02", "tag": "travel", "state": "archived",
}


def test_new_document_has_every_property(call):
    file = {"fileName": "a.pdf", "contentType": "application/pdf", "size": 1}
    document = call("POST", "/documents", {"name": "Mine", "files": [file]})[1]["document"]
    assert {k: document[k] for k in PROPERTIES} == {
        "name": "Mine", "description": "", "docType": None, "issueDate": "", "expiryDate": "", "tag": "",
        "state": "current",
    }
    assert "storedFields" not in document


@pytest.mark.parametrize("status", ["uploading", "processing", "failed", "ready"])
def test_properties_can_change_at_any_time(call, add, status):
    document_id = add(status=status)
    code, body = call("PATCH", f"/documents/{document_id}", PROPERTIES)
    assert (code, {k: body[k] for k in PROPERTIES}) == (200, PROPERTIES)
    code, body = call("PATCH", f"/documents/{document_id}", {"expiryDate": "", "tag": "", "state": "current"})
    assert (body["expiryDate"], body["tag"], body["state"], body["issueDate"]) == ("", "", "current", "2026-01-02")


def test_filter_by_properties(call, add):
    call("PATCH", f"/documents/{add(name='A')}", PROPERTIES | {"name": "A"})
    add(name="B")
    for query in ("filter=state:eq:archived", "filter=tag:eq:Travel", "q=travel", "q=what+it",
                  "filter=expiry_date:gt:2026-12-31", "filter=issue_date:lt:2026-12-31"):
        assert names(call, query) == {"A"}, query
    assert names(call, "filter=state:eq:current") == {"B"}
    assert names(call, "filter=expiry_date:lt:2099-01-01") == {"A"}  # no date isn't an early date
    body = call("GET", "/documents", query="filter=state:eq:current")[1]
    assert body["filters"] == {"docTypes": ["visa"], "tags": ["travel"], "fieldKeys": ["expiry_date", "issue_date"]}
    assert body["total"] == 2


def test_document_read_before_it_had_these_properties(call, add):
    document_id = add(fields=PASSPORT)
    item = store.table.get_item(Key={"userId": "alex", "fileId": document_id})["Item"]
    for name in ("description", "issueDate", "expiryDate", "tag", "state"):
        del item[name]
    store.table.put_item(Item=item | {"summary": "A passport."})

    path = f"/documents/{document_id}"
    document = call("GET", path)[1]
    assert (document["description"], document["issueDate"], document["expiryDate"]) == ("A passport.", "", "2030-12-01")
    assert (document["state"], "summary" in document) == ("current", False)
    assert [f["key"] for f in document["fields"]] == ["document_number", "issuer"]

    # Correcting another value, or the other date, doesn't lose the date.
    assert call("PATCH", path, {"issueDate": "2020-12-01"})[1]["expiryDate"] == "2030-12-01"
    assert call("PATCH", path, {"fields": {"issuer": "US"}})[0] == 200
    document = call("GET", path)[1]
    assert (document["issueDate"], document["expiryDate"]) == ("2020-12-01", "2030-12-01")
