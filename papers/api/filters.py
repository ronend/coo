"""Search and filtering, done in code over all of a user's records."""

import re

from models import subject_key

OPERATORS = ("eq", "contains", "lt", "gt")
BUILT_IN = {
    "name": "name",
    "doc_type": "docType",
    "created_at": "createdAt",
    "status": "status",
    "issue_date": "issueDate",
    "expiry_date": "expiryDate",
    "subject": "subject",
    "description": "description",
    "state": "state",
}


class BadFilter(ValueError):
    pass


def parse(text: str) -> tuple[str, str, str]:
    parts = text.split(":", 2)
    if len(parts) != 3 or not parts[0] or not parts[2] or parts[1] not in OPERATORS:
        raise BadFilter("A filter looks like field:operator:value, with eq, contains, lt or gt.")
    return parts[0], parts[1], parts[2]


def visible_fields(record: dict) -> list[dict]:
    return [f for f in record.get("fields") or [] if not f["sensitive"]]


def matches_text(record: dict, q: str) -> bool:
    doc_type = record.get("docType") or ""
    texts = [
        record["name"], record.get("secondaryName"), record["subject"], record["description"], *record["tags"],
        doc_type, doc_type.replace("_", " "),
        *(f["label"] for f in record["files"]),
        *(f["value"] for f in visible_fields(record)),
    ]
    return any(q.casefold() in (text or "").casefold() for text in texts)


def matches(record: dict, field: str, operator: str, wanted: str) -> bool:
    if field == "content_type":
        # A document matches when any of its files does.
        return any(compare(f["contentType"], "text", operator, wanted) for f in record["files"])
    if field == "tag":
        return any(compare(tag, "text", operator, wanted) for tag in record["tags"])
    if field == "subject" and operator == "eq":
        return bool(record["subject"]) and subject_key(record["subject"]) == subject_key(wanted)
    if field in BUILT_IN:
        value, kind = record.get(BUILT_IN[field]), "text"
        # A plain date compares with the day a document was added, not the exact time.
        if field == "created_at" and len(wanted) == 10:
            value = value[:10]
    else:
        found = next((f for f in visible_fields(record) if f["key"] == field), None)
        value, kind = (found["value"], found["type"]) if found else (None, "text")
    return bool(value) and compare(value, kind, operator, wanted)


def compare(value: str, kind: str, operator: str, wanted: str) -> bool:
    if operator == "contains":
        return wanted.casefold() in value.casefold()

    a, b = value.casefold(), wanted.casefold()
    if kind == "number":
        numbers = _number(value), _number(wanted)
        if None not in numbers:
            a, b = numbers
        elif operator != "eq":
            return False
    return {"eq": a == b, "lt": a < b, "gt": a > b}[operator]


def _number(text: str) -> float | None:
    """The number in a printed value such as "$1,234.50"."""
    try:
        return float(re.sub(r"[^\d.\-]", "", text))
    except ValueError:
        return None


def subjects(records: list[dict]) -> list[dict]:
    """Every subject and how many documents it has. A subject exists while a document has it."""
    found = {}
    for record in records:
        if record["subject"]:
            entry = found.setdefault(subject_key(record["subject"]), {"name": record["subject"], "documents": 0})
            entry["documents"] += 1
    return [found[key] for key in sorted(found)]


def choices(records: list[dict]) -> dict:
    """What the UI can offer in its filter menus."""
    keys = {f["key"] for r in records for f in visible_fields(r)}
    keys |= {key for key in ("issue_date", "expiry_date") if any(r[BUILT_IN[key]] for r in records)}
    return {
        "docTypes": sorted({r["docType"] for r in records if r.get("docType")}),
        "subjects": [s["name"] for s in subjects(records)],
        "tags": sorted({tag.casefold(): tag for r in records for tag in r["tags"]}.values(), key=str.casefold),
        "fieldKeys": sorted(keys),
    }
