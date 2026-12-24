"""A password written inside a URL, masked for display; stdlib only, so it rides to remote hosts."""

import re
from typing import Any

# The engine's mask placeholder; this module cannot import wavecore.core on a remote host.
MASK = "********"
_NON_LETTER_SCHEME_CHARS = "0123456789+.-"
_SCHEME_CHARS = frozenset(
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz" + _NON_LETTER_SCHEME_CHARS
)
# What ends an authority, or ends a quoted value around it.
_AUTHORITY_END = re.compile(r"[\s/?#\"'<>\\`]")
_SEPARATOR = "://"


def mask_url_passwords(text: str) -> str:
    """Every `scheme://user:password@host` in the text as `scheme://user:********@host`."""
    parts: list[str] = []
    done = 0
    separator = text.find(_SEPARATOR)
    while separator != -1:
        authority_start = separator + len(_SEPARATOR)
        scheme_start = _scheme_start(text, done, separator)
        if scheme_start is None:
            separator = text.find(_SEPARATOR, authority_start)
            continue
        stop = _AUTHORITY_END.search(text, authority_start)
        end = stop.start() if stop else len(text)
        parts.append(text[done:scheme_start])
        parts.append(_masked(text[scheme_start:authority_start], text[authority_start:end]))
        done = end
        separator = text.find(_SEPARATOR, done)
    parts.append(text[done:])
    return "".join(parts)


def mask_url_passwords_in(value: Any) -> Any:
    """The value with `mask_url_passwords` applied to every text in it, through lists and maps."""
    top: list[Any] = [value]
    waiting: list[Any] = [top]
    while waiting:
        copy = waiting.pop()
        for place, item in list(copy.items() if isinstance(copy, dict) else enumerate(copy)):
            if isinstance(item, str):
                copy[place] = mask_url_passwords(item)
            elif isinstance(item, dict | list | tuple):
                copy[place] = dict(item) if isinstance(item, dict) else list(item)
                waiting.append(copy[place])
    return top[0]


def _scheme_start(text: str, done: int, separator: int) -> int | None:
    """Where the scheme before `://` starts: its first letter in the run of scheme characters."""
    start = separator
    while start > done and text[start - 1] in _SCHEME_CHARS:
        start -= 1
    scheme = text[start:separator].lstrip(_NON_LETTER_SCHEME_CHARS)
    return separator - len(scheme) if scheme else None


def _masked(scheme: str, authority: str) -> str:
    userinfo, _at, host = authority.rpartition("@")
    user, _colon, password = userinfo.partition(":")
    if not password:
        return scheme + authority
    return f"{scheme}{user}:{MASK}@{host}"
