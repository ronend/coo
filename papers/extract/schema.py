"""What the model must return, and the checks its answer goes through."""

import re
import unicodedata
from datetime import date

DOC_TYPES = [
    "passport", "driver_license", "id_card", "birth_certificate", "visa",
    "insurance", "vehicle_registration", "medical", "invoice", "receipt",
    "contract", "bank_statement", "tax", "certificate", "letter", "other",
]
ALWAYS_SENSITIVE = {"document_number", "account_number"}
# Apostrophes and dashes that programs swap for each other.
LOOKALIKES = str.maketrans({**dict.fromkeys("\u2018\u2019\u02bc`\u00b4", "'"), **dict.fromkeys("\u2010\u2011\u2012\u2013\u2014\u2212", "-")})
DATES = {"issueDate": "issue_date", "expiryDate": "expiry_date"}
MAX_FIELDS = 20  # only the key details, most important first
MAX_VALUE = 500


def _object(**properties) -> dict:
    return {
        "type": "object", "properties": properties,
        "required": list(properties), "additionalProperties": False,
    }


SCHEMA = _object(
    secondary_name={"type": "string"},
    doc_type={"type": "string", "enum": DOC_TYPES},
    subject={"type": "string"},
    description={"type": "string"},
    issue_date={"type": "string"},
    expiry_date={"type": "string"},
    fields={"type": "array", "items": _object(
        key={"type": "string"},
        label={"type": "string"},
        value={"type": "string"},
        type={"type": "string", "enum": ["text", "date", "number"]},
        sensitive={"type": "boolean"},
        page={"type": "integer"},
    )},
)


def clean_fields(found: list[dict], page_texts: list[str | None]) -> list[dict]:
    """The model's fields, checked. `page_texts` has the text of each page read, or None for an image."""
    printed = _plain("\n".join(text or "" for text in page_texts))
    fields, used = [], set()
    for field in found:
        value = field["value"].strip()[:MAX_VALUE]
        if not value or (field["type"] == "date" and not _is_date(value)):
            continue
        key = re.sub(r"[^a-z0-9]+", "_", field["key"].lower()).strip("_") or "value"
        page = min(max(field["page"], 1), len(page_texts))
        has_text = page_texts[page - 1] is not None
        fields.append({
            "key": _unique(key, used),
            "label": field["label"].strip()[:100] or key,
            "value": value,
            "type": field["type"],
            "sensitive": field["sensitive"] or key in ALWAYS_SENSITIVE,
            "page": page,
            # Dates are rewritten, so they can't be looked up.
            "check": has_text and field["type"] != "date" and not _is_printed(value, printed),
            "edited": False,
        })
    return fields[:MAX_FIELDS]


def take_dates(found: dict, before: list[dict]) -> dict:
    """The document's two main dates, each empty if there is none."""
    # In older documents they were among the fields, and could be corrected there.
    edited = {f["key"]: f["value"] for f in before if f["edited"]}
    dates = {name: edited.get(key, found[key].strip()) for name, key in DATES.items()}
    return {name: value if _is_date(value) else "" for name, value in dates.items()}


def match_subject(found: str, known: list[str]) -> str:
    """The subject, written as the user already has it."""
    found = " ".join(found.split())[:100].strip()
    return next((name for name in known if subject_key(name) == subject_key(found)), found)


def subject_key(name: str) -> str:
    """The same for names that look the same, so that each subject is there once; the same as in the API."""
    name = unicodedata.normalize("NFKC", name).translate(LOOKALIKES)
    name = "".join(c for c in name if unicodedata.category(c) != "Cf")  # invisible characters
    return unicodedata.normalize("NFKC", " ".join(name.split()).casefold())


def keep_edited(fields: list[dict], before: list[dict]) -> list[dict]:
    """The new fields, with every value the user corrected put back."""
    edited = {f["key"]: f for f in before if f["edited"]}
    result = [edited.pop(f["key"], f) for f in fields] + list(edited.values())
    return [f for f in result if f["key"] not in DATES.values()]


def _unique(key: str, used: set[str]) -> str:
    name, number = key, 1
    while name in used:
        number += 1
        name = f"{key}_{number}"
    used.add(name)
    return name


def _plain(text: str) -> str:
    return unicodedata.normalize("NFKC", text).casefold()


def _is_printed(value: str, printed: str) -> bool:
    """True if the whole value is in the text, whatever its spaces. "$48" isn't in "$48.20"."""
    characters = r"\s*".join(re.escape(c) for c in "".join(_plain(value).split()))
    return re.search(rf"(?<!\w)(?<!\d[.,]){characters}(?!\w|[.,]\d)", printed) is not None


def _is_date(value: str) -> bool:
    try:
        return date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False
