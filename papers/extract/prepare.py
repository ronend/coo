"""Turns a document's files into what the model reads."""

import base64
import io
import re
from collections.abc import Iterable
from dataclasses import dataclass, field

import pypdfium2 as pdfium
from PIL import Image, ImageOps

from word import doc_text, docx_text

MAX_PAGES = 10
LONG_SIDE = 1568  # Haiku 4.5 shrinks anything larger
DPI = 200
PDF_BYTES = 10_000_000
# Bedrock takes 20 MB in all and 5 MB per image, both after base64, which adds a third.
TOTAL_BYTES = 14_000_000
PAGE_BYTES = 400_000  # kept free for each page still to come
WORD_PAGE = 3000  # characters. A Word file has no pages of its own, so its text is divided.
WORD = {
    "application/msword": doc_text,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": docx_text,
}
# The only types that are ever sent to the model, and how each file starts.
SIGNATURES = {
    "application/pdf": b"%PDF-", "image/png": b"\x89PNG\r\n\x1a\n", "image/jpeg": b"\xff\xd8\xff",
    "application/msword": b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": b"PK\x03\x04",
}

# So a small file can't expand to fill memory. A JPEG can be twice as large, as it is made smaller while decoding.
Image.MAX_IMAGE_PIXELS = 50_000_000


class Unreadable(Exception):
    """A file can't be read. The message is for the user."""


@dataclass
class Prepared:
    content: list[dict] = field(default_factory=list)
    pages: int = 0  # in the whole document
    texts: list[str | None] = field(default_factory=list)  # one for each page to read; None for an image
    used: int = 0

    def room(self) -> int:
        return MAX_PAGES - len(self.texts)

    def add(self, kind: str, media_type: str, data: bytes) -> None:
        self.used += len(data)
        source = {"type": "base64", "media_type": media_type, "data": base64.b64encode(data).decode()}
        self.content.append({"type": kind, "source": source})

    def add_image(self, image: Image.Image) -> None:
        self.add("image", "image/jpeg", _jpeg(image, (TOTAL_BYTES - self.used) // self.room()))
        self.texts.append(None)


def prepare(files: Iterable[tuple[str, str, bytes | None]]) -> Prepared:
    """Takes each file's label, type and bytes, in order. The bytes are None for a file AI can't read."""
    result = Prepared()
    for number, (label, content_type, data) in enumerate(files, 1):
        title = f"File {number}" + (f" ({label})" if label else "")
        if data is None:
            continue
        if not data.startswith(SIGNATURES[content_type]):
            raise Unreadable(f"{title} isn't the type of file its name says.")
        try:
            if content_type == "application/pdf":
                _add_pdf(result, title, data)
            elif content_type in WORD:
                _add_word(result, title, WORD[content_type](data))
            else:
                _add_picture(result, title, data)
        except (pdfium.PdfiumError, OSError, SyntaxError, ValueError, Image.DecompressionBombError) as error:
            raise Unreadable(f"{title} can't be opened. It may be damaged, too large or need a password.") from error
    return result


def _introduce(result: Prepared, title: str, pages: int) -> None:
    first = len(result.texts) + 1
    where = f"page {first}" if pages == 1 else f"pages {first} to {first + pages - 1}"
    result.content.append({"type": "text", "text": f"{title}, {where}:"})


def _add_word(result: Prepared, title: str, text: str) -> None:
    text = re.sub(r"\n\s*\n", "\n\n", text).strip()
    if not text:
        raise Unreadable(f"{title} has no text to read. If it is a scan, save it as a PDF.")
    pages = [text[i:i + WORD_PAGE] for i in range(0, len(text), WORD_PAGE)]
    result.pages += len(pages)
    for page in pages[:result.room()]:
        _introduce(result, title, 1)
        result.content.append({"type": "text", "text": page})
        result.texts.append(page)


def _add_picture(result: Prepared, title: str, data: bytes) -> None:
    result.pages += 1
    if not result.room():
        return
    with Image.open(io.BytesIO(data), formats=["PNG", "JPEG"]) as image:
        image.draft("RGB", (LONG_SIDE, LONG_SIDE))  # decodes a large JPEG at a smaller size
        if image.width * image.height > Image.MAX_IMAGE_PIXELS:
            raise ValueError("too many pixels to decode")
        transparent = image.has_transparency_data
        image = image.convert("RGBA" if transparent else "RGB")
        image.thumbnail((LONG_SIDE, LONG_SIDE))  # before anything else, to save memory
        if transparent:
            image = Image.alpha_composite(Image.new("RGBA", image.size, "white"), image).convert("RGB")
        _introduce(result, title, 1)
        result.add_image(ImageOps.exif_transpose(image))


def _add_pdf(result: Prepared, title: str, data: bytes) -> None:
    with pdfium.PdfDocument(data) as pdf:
        pdf.init_forms()  # so filled-in forms show their values
        result.pages += len(pdf)
        count = min(len(pdf), result.room())
        if not count:
            return
        _introduce(result, title, count)

        texts = [pdf[i].get_textpage().get_text_bounded() for i in range(count)]
        if all(text.strip() for text in texts):
            if count < len(pdf) or b"/Encrypt" in data:
                data = _first_pages(pdf, count)
            left = TOTAL_BYTES - result.used - len(data)
            if len(data) <= PDF_BYTES and left >= PAGE_BYTES * (result.room() - count):
                result.add("document", "application/pdf", data)
                result.texts += texts
                return
        for i in range(count):
            page = pdf[i]
            scale = min(DPI / 72, LONG_SIDE / max(page.get_size()))
            result.add_image(page.render(scale=scale).to_pil().convert("RGB"))


def _first_pages(pdf: pdfium.PdfDocument, count: int) -> bytes:
    with pdfium.PdfDocument.new() as part:
        part.import_pages(pdf, list(range(count)))
        output = io.BytesIO()
        part.save(output)
    return output.getvalue()


def _jpeg(image: Image.Image, limit: int) -> bytes:
    limit = min(limit, 3_700_000)
    while True:
        for quality in (90, 75, 60):
            output = io.BytesIO()
            image.save(output, "JPEG", quality=quality)
            if output.tell() <= limit:
                return output.getvalue()
        image = image.resize((max(1, image.width * 3 // 4), max(1, image.height * 3 // 4)))
