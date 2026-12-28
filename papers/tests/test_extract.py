import base64
import io
import zipfile
from pathlib import Path

import anthropic
import boto3
import httpx2
import pypdfium2 as pdfium
import pytest
from PIL import Image

import handler as extract
import models
import prepare
import schema
import store
import word
from conftest import field
from test_details import LOOKS_THE_SAME
from test_documents import BACK, FRONT, PDF, ZIP, arrive, create, old  # noqa: F401

PNG = {"fileName": "a.png", "contentType": "image/png", "size": 10}
DOC = {"fileName": "a.doc", "contentType": "application/msword", "size": 10}
DOCX = {"fileName": "a.docx", "size": 10,
        "contentType": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}
OLD_WORD = (Path(__file__).parent / "letter.doc").read_bytes()  # made up, and saved by macOS's textutil


def picture(kind="JPEG", size=(300, 200), **options):
    output = io.BytesIO()
    Image.new("RGB", size, "white").save(output, kind, **options)
    return output.getvalue()


def text_pdf(*pages):
    """A PDF with real text, one string for each page."""
    kids = " ".join(f"{4 + 2 * i} 0 R" for i in range(len(pages)))
    objects = [
        "<</Type/Catalog/Pages 2 0 R>>", f"<</Type/Pages/Kids[{kids}]/Count {len(pages)}>>",
        "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ]
    for i, text in enumerate(pages):
        stream = f"BT /F1 12 Tf 72 700 Td ({text}) Tj ET"
        objects += [
            f"<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents {5 + 2 * i} 0 R>>",
            f"<</Length {len(stream)}>>stream\n{stream}\nendstream",
        ]
    data, offsets = "%PDF-1.4\n", []
    for number, body in enumerate(objects, 1):
        offsets.append(len(data))
        data += f"{number} 0 obj{body}endobj\n"
    table = "".join(f"{offset:010} 00000 n \n" for offset in offsets)
    size = len(objects) + 1
    return (f"{data}xref\n0 {size}\n0000000000 65535 f \n{table}"
            f"trailer<</Size {size}/Root 1 0 R>>\nstartxref\n{len(data)}\n%%EOF").encode()


def scanned_pdf(pages=1):
    first, *rest = [Image.new("RGB", (850, 1100), "white") for _ in range(pages)]
    output = io.BytesIO()
    first.save(output, "PDF", save_all=True, append_images=rest)
    return output.getvalue()


def docx(body, **parts):
    """A Word file with this XML in its body."""
    names = "xmlns:w='http://schemas.openxmlformats.org/wordprocessingml/2006/main' " \
            "xmlns:mc='http://schemas.openxmlformats.org/markup-compatibility/2006'"
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, xml in {"document": body, **parts}.items():
            archive.writestr(f"word/{name}.xml", f"<w:document {names}>{xml}</w:document>")
    return output.getvalue()


def paragraph(text):
    return f"<w:p><w:r><w:t>{text}</w:t></w:r></w:p>"


def value(key="note", text="x", **changes):
    return {"key": key, "label": key, "value": text, "type": "text", "sensitive": False, "page": 1} | changes


def get(call, document_id):
    return call("GET", f"/documents/{document_id}")[1]


def sent(model):
    """The kinds of blocks in the last request, without the text ones."""
    return [b["type"] for b in model.requests[-1]["messages"][0]["content"] if b["type"] != "text"]


def run(events):
    while events:
        extract.handler(events.pop(0), None)


# --- Reading ---

@pytest.mark.parametrize("file, body, kinds", [
    (PDF, text_pdf("Policy 12"), ["document"]),
    (PDF, scanned_pdf(2), ["image", "image"]),
    (PNG, picture("PNG"), ["image"]),
    (FRONT, picture(), ["image"]),
])
def test_each_type_is_read(call, model, file, body, kinds):
    model.answer["fields"] = [value("document_number", "AB 1")]
    document_id, files = create(call, file, name="Mine")
    arrive(document_id, *files, body=body)
    document = get(call, document_id)
    assert (document["status"], document["name"], document["docType"]) == ("ready", "Mine", "driver_license")
    assert document["secondaryName"] == "Ohio driver license, Alex Doe"
    assert document["fields"][0]["sensitive"] is True
    assert document["extraction"]["inputTokens"] == 1200
    assert not {"readId", "readFiles", "retries", "corrected"} & document.keys()
    assert sent(model) == kinds


def test_request(call, model):
    document_id, files = create(call, FRONT, BACK)
    arrive(document_id, *files, body=picture())
    request = model.requests[0]
    assert request["model"] == "us.anthropic.claude-haiku-4-5-20251001-v1:0"
    assert request["output_config"].keys() == {"format"}  # Haiku 4.5 rejects effort
    assert not {"temperature", "top_p", "top_k", "thinking", "tools"} & request.keys()
    texts = [b["text"] for b in request["messages"][0]["content"] if b["type"] == "text"]
    assert texts == ["File 1 (front), page 1:", "File 2 (back), page 2:", "There are no known subjects yet."]


def test_front_and_back_are_read_once_even_if_events_repeat(call, model):
    document_id, (front, back) = create(call, FRONT, BACK)
    for file_id in (back, back, front, front, back):
        arrive(document_id, file_id, body=picture())
    assert len(model.requests) == 1
    assert sent(model) == ["image", "image"]


@pytest.mark.parametrize("body", [b"just text", b"%PDF-1.7 broken", b""])
def test_not_really_a_pdf(call, model, body):
    document_id, files = create(call, PDF)
    arrive(document_id, *files, body=body)
    document = get(call, document_id)
    assert document["status"] == "failed" and document["error"].startswith("File 1 ")
    assert model.requests == []


def api_error(kind, status):
    response = httpx2.Response(status, request=httpx2.Request("POST", "https://test"))
    return kind("Secret name", response=response, body=None)


@pytest.mark.parametrize("change, message", [
    ({"stop_reason": "refusal"}, "couldn't read"),
    ({"stop_reason": "max_tokens"}, "too many details"),
    ({"error": api_error(anthropic.BadRequestError, 400)}, "couldn't read"),
    ({"error": api_error(anthropic.NotFoundError, 404)}, "isn't set up"),
    ({"error": api_error(anthropic.RateLimitError, 429)}, "busy"),
    ({"error": RuntimeError("Secret name")}, "Something went wrong"),
    ({"answer": {}}, "Something went wrong"),
])
def test_failures_have_a_plain_message(call, model, capsys, change, message):
    vars(model).update(change)
    document_id, files = create(call, FRONT)
    arrive(document_id, *files, body=picture())
    document = get(call, document_id)
    assert document["status"] == "failed" and message in document["error"]
    logs = capsys.readouterr().out
    assert document_id in logs and "Secret" not in logs and "Ohio" not in logs


# --- Try again ---

def test_try_again(call, model, invoked):
    model.stop_reason = "refusal"
    document_id, files = create(call, FRONT)
    arrive(document_id, *files, body=picture())
    path = f"/documents/{document_id}/extract"
    for _ in range(3):
        status, body = call("POST", path)
        assert (status, body["status"], body["error"]) == (202, "processing", None)
        assert call("POST", path)[0] == 409  # already being read
        assert len(invoked) == 1
        run(invoked)
        assert get(call, document_id)["status"] == "failed"
    assert call("POST", path)[1]["error"]["code"] == "too_many_tries"
    assert len(model.requests) == 4


def test_try_again_only_when_failed(call, add, invoked):
    document_id = add()
    assert call("POST", f"/documents/{document_id}/extract")[0] == 409
    assert call("POST", f"/documents/{document_id}/extract", user="sam")[0] == 404
    assert invoked == []


def test_two_clicks_at_once_start_one_reading(add, invoked):
    seen = store.get_document("alex", add(status="failed"))
    store.read_again(seen)
    with pytest.raises(store.Conflict):
        store.read_again(seen)
    assert len(invoked) == 1


def test_document_from_before_several_files_can_be_read(call, model, invoked, old):  # noqa: F811
    boto3.client("s3").put_object(Bucket="papers-files-test", Key="files/alex/f_old", Body=picture("PNG"))
    assert call("POST", "/documents/f_old/extract")[0] == 202
    run(invoked)
    assert get(call, "f_old")["status"] == "ready"


def test_abandoned_upload_can_be_read_without_the_missing_file(call, model, invoked):
    document_id, (front, _) = create(call, FRONT, BACK)
    arrive(document_id, front, body=picture())
    item = store.table.get_item(Key={"userId": "alex", "fileId": document_id})["Item"]
    for file in item["files"].values():
        file["addedAt"] = "2020-01-01T00:00:00Z"
    store.table.put_item(Item=item)
    assert call("POST", f"/documents/{document_id}/extract")[0] == 202
    run(invoked)
    assert get(call, document_id)["status"] == "ready"
    assert sent(model) == ["image"]


# --- Reading again when files change ---

@pytest.fixture
def license(call, model):
    """A document that was read, then corrected."""
    model.answer["fields"] = [value("state", "Ohio"), value("plate", "ABC")]
    document_id, files = create(call, FRONT, BACK)
    arrive(document_id, *files, body=picture())
    status, _ = call("PATCH", f"/documents/{document_id}", {"secondaryName": "My name", "fields": {"state": "Iowa"}})
    assert status == 200
    return document_id, files


def details(document):
    return document["secondaryName"], {f["key"]: f["value"] for f in document["fields"]}


def test_properties_are_filled_in(call, model):
    model.answer |= {"issue_date": "2024-12-01", "expiry_date": "2030-02-30"}
    model.answer["fields"] = [value("expiry_date", "2031-01-01", type="date"), value("plate", "A")]
    document_id, files = create(call, FRONT)
    arrive(document_id, *files, body=picture())
    document = get(call, document_id)
    assert (document["description"], document["issueDate"]) == ("A driver license.", "2024-12-01")
    assert document["expiryDate"] == ""  # not a real date
    assert [f["key"] for f in document["fields"]] == ["plate"]
    assert (document["tags"], document["state"]) == ([], "current")


def test_subject_reuses_a_known_one(call, add, model):
    add(subject="Alex Doe")
    add(subject="Someone else's", user="sam")
    model.answer["subject"] = "ALEX  DOE"
    document_id, files = create(call, FRONT)
    arrive(document_id, *files, body=picture())
    assert get(call, document_id)["subject"] == "Alex Doe"
    assert model.requests[0]["messages"][0]["content"][-1]["text"] == "Known subjects:\nAlex Doe"


def test_subjects_are_compared_like_in_the_api():
    for known, typed in LOOKS_THE_SAME:
        assert schema.match_subject(typed, ["Other", known]) == known
        assert schema.subject_key(typed) == models.subject_key(typed) == models.subject_key(known)


def test_renamed_subject_survives_reading_again(call, model, invoked):
    model.answer["subject"] = "Alexander Doe"
    document_id, (front, back) = create(call, FRONT, BACK)
    arrive(document_id, front, back, body=picture())
    assert call("PATCH", "/subjects", {"name": "Alexander Doe", "newName": "Alex"})[0] == 200
    call("DELETE", f"/documents/{document_id}/files/{back}")
    run(invoked)
    document = get(call, document_id)
    assert (document["status"], document["subject"]) == ("ready", "Alex")


def test_changes_made_while_being_read_are_kept(call, model, monkeypatch):
    document_id, files = create(call, FRONT)
    answer = model.create

    def slow(**request):
        assert call("PATCH", f"/documents/{document_id}", {"expiryDate": "2040-01-01", "tags": ["car"]})[0] == 200
        return answer(**request)

    model.create = slow
    model.answer["expiry_date"] = "2030-01-01"
    arrive(document_id, *files, body=picture())
    document = get(call, document_id)
    assert (document["status"], document["expiryDate"], document["tags"]) == ("ready", "2040-01-01", ["car"])


def test_edited_date_of_an_older_document_is_kept():
    before = [field("expiry_date", "2031-01-01", "date", edited=True)]
    assert schema.take_dates({"issue_date": "", "expiry_date": "2030-01-01"}, before)["expiryDate"] == "2031-01-01"
    assert schema.keep_edited([], before) == []


def test_adding_a_file_reads_again_and_keeps_corrections(call, model, license):
    document_id, _ = license
    model.answer |= {"fields": [value("plate", "XYZ")], "doc_type": "visa"}
    new = call("POST", f"/documents/{document_id}/files", {"files": [BACK], "readWithAi": True})[1]["uploads"][0]["fileId"]
    assert get(call, document_id)["status"] == "ready"
    arrive(document_id, new, body=picture())
    document = get(call, document_id)
    assert len(model.requests) == 2 and len(sent(model)) == 3
    assert details(document) == ("My name", {"plate": "XYZ", "state": "Iowa"})
    assert document["docType"] == "visa"


def test_marks_stay_when_a_document_is_read_again(call, invoked, license):
    document_id, (front, _) = license
    for item in ("fields.plate", "tags"):
        assert call("PATCH", f"/documents/{document_id}/marks", {"item": item, "marked": True})[0] == 200
    call("DELETE", f"/documents/{document_id}/files/{front}")
    run(invoked)
    document = get(call, document_id)
    assert (document["status"], document["marked"]) == ("ready", ["fields.plate", "tags"])


def test_removing_a_file_reads_again(call, model, invoked, license):
    document_id, (front, _) = license
    status, body = call("DELETE", f"/documents/{document_id}/files/{front}")
    assert (status, body["status"]) == (200, "processing")
    run(invoked)
    assert get(call, document_id)["status"] == "ready"
    assert len(model.requests) == 2 and len(sent(model)) == 1


def test_removing_a_file_that_never_arrived_reads_nothing(call, model, invoked, license):
    document_id, _ = license
    new = call("POST", f"/documents/{document_id}/files", {"files": [BACK], "readWithAi": True})[1]["uploads"][0]["fileId"]
    assert call("DELETE", f"/documents/{document_id}/files/{new}")[1]["status"] == "ready"
    assert invoked == [] and len(model.requests) == 1


def test_details_survive_a_failed_second_reading(call, model, invoked, license):
    document_id, (front, _) = license
    model.stop_reason = "refusal"
    call("DELETE", f"/documents/{document_id}/files/{front}")
    assert call("PATCH", f"/documents/{document_id}", {"fields": {"plate": "X"}})[0] == 409  # being read
    run(invoked)
    document = get(call, document_id)
    assert (document["status"], details(document)) == ("failed", ("My name", {"state": "Iowa", "plate": "ABC"}))
    assert call("PATCH", f"/documents/{document_id}", {"docType": "visa"})[0] == 200


def test_a_result_that_is_out_of_date_is_dropped(call, model, license):
    document_id, _ = license
    new = call("POST", f"/documents/{document_id}/files", {"files": [BACK], "readWithAi": True})[1]["uploads"][0]["fileId"]
    key = {"userId": "alex", "fileId": document_id}
    extract.arrived("alex", document_id, new, 5)
    first = extract.claim("alex", document_id)
    assert extract.claim("alex", document_id) is None
    store.table.update_item(Key=key, UpdateExpression="REMOVE readFiles")
    second = extract.claim("alex", document_id)
    assert extract.save(first, {"status": "failed"}) is False
    assert extract.save(second, {"status": "ready"}) is True


def test_a_document_deleted_while_being_read_stays_deleted(call, license):
    document_id, _ = license
    store.table.update_item(Key={"userId": "alex", "fileId": document_id}, UpdateExpression="REMOVE readFiles")
    document = extract.claim("alex", document_id)
    call("DELETE", f"/documents/{document_id}")
    assert extract.save(document, {"status": "ready"}) is False
    assert store.list_documents("alex") == []


# --- Preparing files ---

def as_image(block):
    data = base64.b64decode(block["source"]["data"])
    return Image.open(io.BytesIO(data)), len(data)


def test_only_ten_pages_are_read_across_files():
    result = prepare.prepare([
        ("", "image/jpeg", picture()),
        ("", "application/pdf", text_pdf(*[f"Page {n}" for n in range(12)])),
        ("", "image/jpeg", picture()),
    ])
    assert (result.pages, len(result.texts)) == (14, 10)
    assert [b["type"] for b in result.content] == ["text", "image", "text", "document"]
    assert result.content[2]["text"] == "File 2, pages 2 to 10:"
    part = pdfium.PdfDocument(base64.b64decode(result.content[3]["source"]["data"]))
    assert len(part) == 9


def test_large_photo_is_turned_upright_and_made_smaller():
    exif = Image.Exif()
    exif[0x0112] = 6  # taken with the phone on its side
    result = prepare.prepare([("", "image/jpeg", picture(size=(6000, 4000), exif=exif))])
    image, _ = as_image(result.content[1])
    assert image.width < image.height <= 1568


def test_noisy_pages_stay_within_the_limits():
    noise = io.BytesIO()
    Image.effect_noise((2500, 2500), 120).convert("RGB").save(noise, "JPEG", quality=95)
    result = prepare.prepare([("", "image/jpeg", noise.getvalue())] * 10)
    sizes = [as_image(b)[1] for b in result.content if b["type"] == "image"]
    assert len(sizes) == 10 and sum(sizes) <= prepare.TOTAL_BYTES
    assert max(sizes) * 4 / 3 < 5_000_000


def test_large_pdf_is_sent_as_images(monkeypatch):
    monkeypatch.setattr(prepare, "PDF_BYTES", 10)
    result = prepare.prepare([("", "application/pdf", text_pdf("Hello"))])
    image, _ = as_image(result.content[1])
    assert max(image.size) == 1568


def test_image_that_would_fill_memory_is_refused():
    with pytest.raises(prepare.Unreadable):
        prepare.prepare([("", "image/png", picture("PNG", (11_000, 11_000)))])


def test_transparent_picture_gets_a_white_background():
    output = io.BytesIO()
    Image.new("RGBA", (50, 50), (0, 0, 0, 0)).save(output, "PNG")
    image, _ = as_image(prepare.prepare([("", "image/png", output.getvalue())]).content[1])
    assert image.getpixel((5, 5)) == (255, 255, 255)


def texts(request):
    return [b["text"] for b in request["messages"][0]["content"] if b["type"] == "text"]


@pytest.mark.parametrize("file, body", [(DOCX, docx(paragraph("Policy AB-123"))), (DOC, OLD_WORD)])
def test_word_files_are_read_as_text(call, model, file, body):
    model.answer["fields"] = [value("policy_number", "AB-123"), value("other", "ZZ-9")]
    document_id, files = create(call, file)
    arrive(document_id, *files, body=body)
    document = get(call, document_id)
    assert (document["status"], document["error"]) == ("ready", None)
    assert [f["check"] for f in document["fields"]] == [False, True]
    assert texts(model.requests[0])[0] == "File 1, page 1:" and "Policy AB-123" in texts(model.requests[0])[1]
    assert sent(model) == []


def test_text_of_a_new_word_file():
    body = (
        "<w:p><w:r><w:t>Name</w:t><w:tab/><w:t>Alex</w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del></w:p>"
        "<mc:AlternateContent><mc:Choice>" + paragraph("Box") + "</mc:Choice><mc:Fallback>" + paragraph("Box") + "</mc:Fallback></mc:AlternateContent>")
    data = docx(body, header1=paragraph("Top"), footer1=paragraph("End"))
    assert word.docx_text(data) == "Top\n\nName\tAlex\nBox\n\nEnd\n"


def test_text_of_an_old_word_file():
    text = word.doc_text(OLD_WORD)
    assert text.splitlines()[:3] == ["Example Insurance", "Policy AB-123", "Zoë pays €20 to Łukasz"]


@pytest.mark.parametrize("kind, data", [
    (DOCX, docx("")), (DOCX, b"PK\x03\x04 not a zip"), (DOCX, docx("<w:p>") + b"x"),
    (DOCX, docx(paragraph("a")).replace(b"word/document.xml", b"word/somethin.xml")),
    (DOCX, OLD_WORD), (DOC, OLD_WORD[:600]), (DOC, OLD_WORD[:8] + bytes(2000)), (DOC, docx(paragraph("a"))),
])
def test_a_bad_word_file_has_a_plain_message(kind, data):
    with pytest.raises(prepare.Unreadable):
        prepare.prepare([("", kind["contentType"], data)])


def test_word_files_that_expand_are_refused(monkeypatch):
    with pytest.raises(ValueError):
        word._xml_text(b"<!DOCTYPE a [<!ENTITY b 'c'>]><a>&b;</a>")
    monkeypatch.setattr(word, "MAX_XML", 1000)
    with pytest.raises(ValueError):
        word.docx_text(docx(paragraph("a" * 2000)))


def test_a_long_word_file_is_cut_like_other_documents():
    data = docx(paragraph("x" * prepare.WORD_PAGE * 12))
    result = prepare.prepare([("", "image/jpeg", picture()), ("", DOCX["contentType"], data)])
    assert (result.pages, len(result.texts)) == (13, 10)


# --- Files AI can't read ---

def test_types_ai_reads_match_the_api():
    assert set(prepare.SIGNATURES) == models.READABLE


def test_other_types_are_stored_and_never_sent(call, model, invoked):
    document_id, files = create(call, ZIP, ZIP)
    arrive(document_id, *files)
    document = get(call, document_id)
    assert (document["status"], document["unread"], document["extraction"]) == ("ready", False, None)
    assert call("POST", f"/documents/{document_id}/extract")[0] == 409
    assert model.requests == [] and invoked == []


def test_only_the_readable_files_of_a_document_are_sent(call, model, invoked):
    document_id, (archive, front) = create(call, ZIP, FRONT)
    arrive(document_id, archive, body=b"secret")
    assert model.requests == []
    arrive(document_id, front, body=picture())
    assert sent(model) == ["image"] and texts(model.requests[0])[0] == "File 2 (front), page 1:"
    # Another one changes nothing about what was read, and neither does removing it.
    new = call("POST", f"/documents/{document_id}/files", {"files": [ZIP], "readWithAi": True})[1]["uploads"][0]["fileId"]
    arrive(document_id, new)
    assert (get(call, document_id)["status"], get(call, document_id)["unread"]) == ("ready", False)
    call("DELETE", f"/documents/{document_id}/files/{new}")
    # Without its only readable file, there is nothing to read again.
    document = call("DELETE", f"/documents/{document_id}/files/{front}")[1]
    assert (document["status"], document["unread"], document["docType"]) == ("ready", False, "driver_license")
    assert len(model.requests) == 1 and invoked == []


def test_trying_again_without_a_readable_file_ends_as_ready(call, model, invoked):
    document_id, (archive, _) = create(call, ZIP, FRONT)
    arrive(document_id, archive)
    item = store.table.get_item(Key={"userId": "alex", "fileId": document_id})["Item"]
    for file in item["files"].values():
        file["addedAt"] = "2020-01-01T00:00:00Z"
    store.table.put_item(Item=item)
    assert get(call, document_id)["status"] == "failed"
    call("POST", f"/documents/{document_id}/extract")
    run(invoked)
    assert (get(call, document_id)["status"], model.requests) == ("ready", [])


# --- Checking the answer ---

def test_document_types_match_the_api():
    assert schema.DOC_TYPES == list(models.DocType.__args__)


def test_clean_fields():
    fields = schema.clean_fields([
        value("Account Number", "12 34"), value("total", "9.99", page=7),
        value("total", "$ 5.00", type="number"), value("total_2", "x" * 600, page=2), value("empty", " "),
        value("expiry_date", "2030-12-01", type="date"), value("issue_date", "2030-02-30", type="date"),
        value("!!", "PAID"),
    ], ["Account 1234 paid $5.00", None])
    assert [(f["key"], f["check"]) for f in fields] == [
        ("account_number", False), ("total", False), ("total_2", False), ("total_2_2", False),
        ("expiry_date", False), ("value", False),
    ]
    assert fields[0]["sensitive"] and not fields[1]["sensitive"]
    assert fields[1]["page"] == 2 and len(fields[3]["value"]) == 500


def test_only_the_first_fields_are_kept():
    found = [value(f"key_{n}", str(n)) for n in range(schema.MAX_FIELDS + 5)]
    assert [f["value"] for f in schema.clean_fields(found, [None])] == [str(n) for n in range(20)]


def test_value_missing_from_the_text_is_marked():
    fields = schema.clean_fields([value(text="AB-124"), value(text="ab - 123")], ["Number AB-123"])
    assert [f["check"] for f in fields] == [True, False]


@pytest.mark.parametrize("text, check", [
    ("$48.20", False), ("$ 48.20", False), ("48.20", False), ("$48", True), ("8.20", True), ("INV-2", True), ("INV-20", False),
])
def test_part_of_a_value_is_marked(text, check):
    assert schema.clean_fields([value(text=text)], ["Total due: $48.20. (Inv-20)"])[0]["check"] is check


def test_keep_edited():
    before = [field("a", "mine", edited=True), field("b", "old"), field("c", "also mine", edited=True)]
    result = schema.keep_edited([field("b", "new"), field("a", "new")], before)
    assert [f["value"] for f in result] == ["new", "mine", "also mine"]


# --- Only when asked ---

def unread(call, *files):
    document_id, ids = create(call, *files, read=False)
    arrive(document_id, *ids, body=picture())
    return document_id, ids


def test_nothing_is_read_unless_asked(call, model, invoked):
    created = call("POST", "/documents", {"files": [FRONT]})[1]  # leaving it out means no
    arrive(created["document"]["documentId"], created["uploads"][0]["fileId"], body=picture())
    document_id, (front, _) = unread(call, FRONT, BACK)
    for document in call("GET", "/documents")[1]["documents"]:
        assert (document["status"], document["error"], document["extraction"], document["unread"]) == ("ready", None, None, True)
    assert call("DELETE", f"/documents/{document_id}/files/{front}")[1]["status"] == "ready"
    new = call("POST", f"/documents/{document_id}/files", {"files": [FRONT]})[1]["uploads"][0]["fileId"]
    arrive(document_id, new, body=picture())
    assert get(call, document_id)["status"] == "ready"
    assert model.requests == [] and invoked == []


def test_an_unread_document_can_be_read_later(call, model, invoked):
    document_id, _ = unread(call, FRONT, BACK)
    assert call("POST", f"/documents/{document_id}/extract")[0] == 202
    run(invoked)
    document = get(call, document_id)
    assert (document["status"], document["docType"], document["unread"]) == ("ready", "driver_license", False)
    assert len(model.requests) == 1 and sent(model) == ["image", "image"]
    assert call("POST", f"/documents/{document_id}/extract")[0] == 409


def test_file_added_without_asking_keeps_the_details(call, model, invoked, license):
    document_id, _ = license
    new = call("POST", f"/documents/{document_id}/files", {"files": [BACK]})[1]["uploads"][0]["fileId"]
    arrive(document_id, new, body=picture())
    document = get(call, document_id)
    assert (document["status"], document["unread"], len(model.requests)) == ("ready", True, 1)
    assert details(document) == ("My name", {"state": "Iowa", "plate": "ABC"})
    assert call("POST", f"/documents/{document_id}/extract")[0] == 202
    run(invoked)
    assert len(model.requests) == 2 and len(sent(model)) == 3


def test_asking_when_adding_a_file_reads_all_files(call, model):
    document_id, _ = unread(call, FRONT)
    new = call("POST", f"/documents/{document_id}/files", {"files": [BACK], "readWithAi": True})[1]["uploads"][0]["fileId"]
    arrive(document_id, new, body=picture())
    assert get(call, document_id)["status"] == "ready" and sent(model) == ["image", "image"]


def test_a_failed_addition_reads_nothing(call, model, invoked):
    document_id, _ = unread(call, FRONT)
    new = call("POST", f"/documents/{document_id}/files", {"files": [BACK], "readWithAi": True})[1]["uploads"][0]["fileId"]
    document = call("DELETE", f"/documents/{document_id}/files/{new}")[1]
    assert (document["status"], document["unread"]) == ("ready", True)
    assert model.requests == [] and invoked == []


def test_unread_document_with_an_abandoned_file_is_ready(call, model):
    document_id, (front, _) = create(call, FRONT, BACK, read=False)
    arrive(document_id, front, body=picture())
    item = store.table.get_item(Key={"userId": "alex", "fileId": document_id})["Item"]
    for file in item["files"].values():
        file["addedAt"] = "2020-01-01T00:00:00Z"
    store.table.put_item(Item=item)
    assert (get(call, document_id)["status"], model.requests) == ("ready", [])


# --- Fields the user gives ---

@pytest.mark.parametrize("read", [False, True])
def test_fields_given_at_upload(call, model, read):
    model.answer["fields"] = [value("plate", "AI"), value("state", "Ohio")]
    body = {"files": [FRONT], "readWithAi": read, "fields": [{"label": "Plate", "value": "Mine"}]}
    created = call("POST", "/documents", body)[1]
    assert [f["value"] for f in created["document"]["fields"]] == ["Mine"]
    document_id = created["document"]["documentId"]
    arrive(document_id, created["uploads"][0]["fileId"], body=picture())
    document = get(call, document_id)
    expected = {"plate": "Mine", "state": "Ohio"} if read else {"plate": "Mine"}
    assert (document["status"], details(document)[1]) == ("ready", expected)
    assert len(model.requests) == int(read)


def test_a_field_added_just_before_reading_starts_is_kept(call, model, monkeypatch):
    document_id, files = create(call, FRONT)
    update, added = extract._update, []

    def add_first(*args, **changes):
        if ":processing" in changes["ExpressionAttributeValues"] and not added:
            added.append(call("POST", f"/documents/{document_id}/fields", {"fields": [{"label": "Late", "value": "x"}]})[0])
        return update(*args, **changes)

    monkeypatch.setattr(extract, "_update", add_first)
    arrive(document_id, *files, body=picture())
    assert added == [201] and details(get(call, document_id))[1] == {"late": "x"}
