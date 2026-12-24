"""The one PEM-or-path reader every TLS consumer shares (REQ-5.1.4, REQ-3.4.1.6).

It also holds the home-relative path join the cores carried to a remote host share.
"""

import os
from typing import Any

from wavecore.plugins._file_ops import refuse_wave_scheme

PEM_MARKER = "-----BEGIN"
CA_CERTIFICATE = "CA Certificate"
CLIENT_CERTIFICATE = "Client Certificate"
CLIENT_KEY = "Client Key"


class NotPemText(ValueError):
    """A TLS file that is not there or holds no PEM text, by its row's label (REQ-4.5.16)."""


def is_pem(material: str) -> bool:
    """Whether certificate material is inline PEM text rather than a path."""
    return PEM_MARKER in material


def names_key_file(name: str, value: Any) -> bool:
    """A Client Key row that names a file, which the log shows; key text stays hidden."""
    return name == "client_key" and isinstance(value, str) and not is_pem(value)


def expand_home(path: str) -> str:
    """`~` and `~/x` under this process user's home; `~name` and an inner `~` stay as written."""
    return os.path.expanduser(path) if path == "~" or path.startswith("~/") else path


def from_home(path: str) -> str:
    """An absolute path unchanged; `~`, `~/x` and a relative path start at this user's home."""
    return os.path.join(os.path.expanduser("~"), expand_home(path))


def read_pem(material: str, label: str = CA_CERTIFICATE) -> str:
    """Inline PEM unchanged; else the file's PEM text, a relative path starting from home."""
    if is_pem(material):
        return material
    try:
        refuse_wave_scheme(material)
    except ValueError as refused:
        raise NotPemText(str(refused)) from None
    with open(from_home(material), encoding="utf-8") as handle:
        try:
            text = handle.read()
        except UnicodeDecodeError:
            text = ""
    if not is_pem(text):
        raise NotPemText(f"{label} is not PEM text: {material}")
    return text
