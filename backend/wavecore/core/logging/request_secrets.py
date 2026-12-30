"""Secret values of a request that carry no flag there, for the server log to hide (REQ-6.4.1)."""

import contextvars
from typing import Any

_request_secrets: contextvars.ContextVar[list[Any] | None] = contextvars.ContextVar(
    "request_secrets", default=None
)


def collect_request_secrets() -> None:
    """Start an empty list for this request; the code that answers it adds to the same list."""
    _request_secrets.set([])


def note_request_secret(value: Any) -> None:
    """Name a request value as a secret, where only the server knows its declaration is one."""
    noted = _request_secrets.get()
    if noted is not None and value not in (None, ""):
        noted.append(value)


def is_request_secret(value: Any) -> bool:
    """Whether this request named the value as a secret."""
    return value in (_request_secrets.get() or ())
