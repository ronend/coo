"""What the API accepts."""

from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

MAX_FILE_BYTES = 20 * 1024 * 1024
MAX_FILES_PER_USER = 200
MAX_FILES_PER_DOCUMENT = 10

ContentType = Literal["application/pdf", "image/png", "image/jpeg"]
DocType = Literal[
    "passport", "driver_license", "id_card", "birth_certificate", "visa",
    "insurance", "vehicle_registration", "medical", "invoice", "receipt",
    "contract", "bank_statement", "tax", "certificate", "letter", "other",
]
Name = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
Label = Annotated[str, StringConstraints(strip_whitespace=True, max_length=50)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]
Value = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]


class NewFile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: Label = ""
    fileName: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
    contentType: ContentType
    size: int = Field(gt=0)


class NewFiles(BaseModel):
    model_config = ConfigDict(extra="forbid")

    files: list[NewFile] = Field(min_length=1, max_length=MAX_FILES_PER_DOCUMENT)


class NewDocument(NewFiles):
    name: Name = ""


class FileChanges(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: Label


class Changes(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[Name, StringConstraints(min_length=1)] = None
    secondaryName: Name = None
    docType: DocType = None
    description: Description = None
    issueDate: Value = None  # YYYY-MM-DD, or empty
    expiryDate: Value = None
    tag: Label = None
    state: Literal["current", "archived"] = None
    fields: dict[str, Value] = None


def is_date(value: str) -> bool:
    """True for a real date written as YYYY-MM-DD."""
    try:
        return date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False
