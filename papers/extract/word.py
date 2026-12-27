"""The text of a Word document, new (.docx) or old (.doc)."""

import io
import re
import struct
import zipfile
from xml.etree import ElementTree

import olefile

MAX_XML = 50_000_000  # so a small file can't expand to fill memory
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
FALLBACK = "{http://schemas.openxmlformats.org/markup-compatibility/2006}Fallback"
BREAKS = {W + "p": "\n", W + "br": "\n", W + "cr": "\n", W + "tab": "\t"}


def docx_text(data: bytes) -> str:
    """The headers, the text and the footers. ValueError if it isn't a Word document."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            names = archive.namelist()
            headers, footers = (
                sorted(n for n in names if re.fullmatch(rf"word/{kind}\d*\.xml", n)) for kind in ("header", "footer"))
            parts = [archive.getinfo(n) for n in [*headers, "word/document.xml", *footers]]
            if sum(part.file_size for part in parts) > MAX_XML:
                raise ValueError("too large")
            return "\n".join(_xml_text(archive.read(part)) for part in parts)
    except (zipfile.BadZipFile, KeyError, ElementTree.ParseError, NotImplementedError, RuntimeError) as error:
        raise ValueError("not a Word document") from error


def _xml_text(xml: bytes) -> str:
    if b"<!DOCTYPE" in xml:  # Word never writes one, and it can make a small file expand
        raise ValueError("unexpected XML")
    text, waiting = [], [(ElementTree.fromstring(xml), False)]
    while waiting:
        element, done = waiting.pop()
        if done:
            text.append(BREAKS[element.tag])
        elif element.tag == W + "t":
            text.append(element.text or "")
        elif element.tag != FALLBACK:  # a second copy of a text box, for old versions of Word
            if element.tag in BREAKS:
                waiting.append((element, True))
            waiting += [(child, False) for child in reversed(element)]
    return "".join(text)


def doc_text(data: bytes) -> str:
    """The text of a Word 97 to 2003 file, from its list of pieces. ValueError if there is none."""
    try:
        with olefile.OleFileIO(io.BytesIO(data)) as ole:
            main = ole.openstream("WordDocument").read()
            magic, flags = struct.unpack_from("<H8xH", main)
            if magic != 0xA5EC or flags & 0x0100:
                raise ValueError("too old, or has a password")
            table = ole.openstream("1Table" if flags & 0x0200 else "0Table").read()
        start, length = struct.unpack_from("<II", main, 0x01A2)
        return _tidy("".join(_pieces(main, table[start:start + length])))
    except (OSError, struct.error, IndexError) as error:
        raise ValueError("not a Word document") from error


def _pieces(main: bytes, listed: bytes):
    at = 0
    while listed[at] == 1:  # formatting, which comes before the pieces
        at += 3 + struct.unpack_from("<H", listed, at + 1)[0]
    if listed[at] != 2:
        raise ValueError("no text")
    count = (struct.unpack_from("<I", listed, at + 1)[0] - 4) // 12
    positions = struct.unpack_from(f"<{count + 1}I", listed, at + 5)
    for i in range(count):
        offset = struct.unpack_from("<I", listed, at + 5 + 4 * (count + 1) + 8 * i + 2)[0]
        size = positions[i + 1] - positions[i]
        if offset & 0x40000000:  # one byte for each character
            offset = (offset & 0x3FFFFFFF) // 2
            yield main[offset:offset + size].decode("cp1252", "replace")
        else:
            yield main[offset:offset + 2 * size].decode("utf-16-le", "replace")


def _tidy(text: str) -> str:
    # A field, such as a link, is its code, then what the page shows.
    text = re.sub(r"\x13[^\x13\x14\x15]*\x14?", "", text)
    text = re.sub(r"[\r\x07\x0b\x0c]", "\n", text)
    return re.sub(r"[\x00-\x08\x0e-\x1f]", "", text)
