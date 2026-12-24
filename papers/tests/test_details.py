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
        createdAt="2026-01-05T10:00:00Z")
    add(name="Car", docType="bank_statement", summary="A Honda loan.",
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
        "fieldKeys": ["expiry_date", "issuer", "note", "total_amount"],
    }
    assert [f["name"] for f in call("GET", "/documents")[1]["documents"]] == ["Car", "Passport"]


def test_correct_a_value_and_find_it(call, add):
    document_id = add(fields=PASSPORT)
    status, body = call("PATCH", f"/documents/{document_id}", {
        "name": "New name", "docType": "visa",
        "fields": {"expiry_date": "2031-01-02", "issuer": ""},
    })
    assert status == 200
    assert (body["name"], body["docType"]) == ("New name", "visa")
    fields = {f["key"]: f for f in body["fields"]}
    assert set(fields) == {"document_number", "expiry_date"}
    assert fields["expiry_date"]["edited"] and not fields["expiry_date"]["check"]
    assert not fields["document_number"]["edited"]
    assert names(call, "filter=expiry_date:eq:2031-01-02") == {"New name"}


def test_saving_unchanged_only_clears_the_check(call, add):
    document_id = add(fields=PASSPORT)
    _, body = call("PATCH", f"/documents/{document_id}", {"fields": {"expiry_date": "2030-12-01"}})
    expiry = body["fields"][1]
    assert (expiry["check"], expiry["edited"]) == (False, False)


@pytest.mark.parametrize("change", [
    {"name": ""}, {"name": None}, {"docType": "spaceship"}, {"status": "ready"},
    {"fields": {"expiry_date": "2030-02-30"}}, {"fields": {"expiry_date": "20301201"}},
    {"fields": {"new_key": "x"}}, {"fields": {"issuer": "x" * 501}},
])
def test_invalid_corrections_change_nothing(call, add, change):
    document_id = add(fields=PASSPORT)
    before = call("GET", f"/documents/{document_id}")[1]
    assert call("PATCH", f"/documents/{document_id}", change)[0] == 400
    assert call("GET", f"/documents/{document_id}")[1] == before


@pytest.mark.parametrize("status", ["uploading", "processing", "failed", "ready"])
def test_any_document_can_be_renamed(call, add, status):
    document_id = add(status=status, error="why")
    code, body = call("PATCH", f"/documents/{document_id}", {"name": "New name"})
    assert (code, body["name"], body["status"], body["error"]) == (200, "New name", status, "why")


@pytest.mark.parametrize("change", [
    {"secondaryName": "x"}, {"docType": "visa"}, {"fields": {}}, {"name": "x", "docType": "visa"},
])
def test_other_details_need_a_document_that_was_read(call, add, change):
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
