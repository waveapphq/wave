"""What the dialects share: the plain DB-API statement call, the TLS row toggle and the
refusal of Driver options that undo the TLS rows (REQ-3.4.1.19)."""

import json
import ssl
from collections.abc import Callable, Mapping
from typing import Any

from wavecore.connectivity.sql._errors import VALIDATION, SqlFailure
from wavecore.connectivity.tls_context import build_context

# The program name every database that accepts one receives (REQ-3.4.1.19).
PROGRAM_NAME = "WAVE"


def execute(cursor: Any, statement: str, binds: Any) -> None:
    """Run one statement, alone without binds and beside them otherwise."""
    if binds is None:
        cursor.execute(statement)
    else:
        cursor.execute(statement, binds)


def tls_context(rows: dict[str, Any], server_name: str) -> ssl.SSLContext | None:
    """A client context under `server_name` when the TLS row is on, else None."""
    return build_context(rows, server_name) if rows.get("tls") else None


TURNS_TLS_OFF = "turns TLS off but TLS is on: turn TLS off with the TLS row instead"
CHANGES_CHECK = (
    "changes the certificate check the TLS rows set: "
    "use CA Certificate and Verify Server Certificate instead"
)
USES_TLS = "uses TLS but TLS is off: turn TLS on, so the block's certificate rows apply"

# Why an option's value is refused, or None when that value leaves the TLS rows' promise whole.
Refusal = Callable[[Any], str | None]


def always(why: str) -> Refusal:
    """Any value of the option is refused."""
    return lambda _value: why


def when_is(expected: Any, why: str) -> Refusal:
    """Only the value that is exactly `expected` (True, False or None) is refused."""
    return lambda value: why if value is expected else None


def shown(value: Any) -> str:
    """A Driver option's value as JSON text gives it, a string as written."""
    return value if isinstance(value, str) else json.dumps(value)


def refused(
    database: str, option: str, value: Any, why: str, *, secret: bool = False
) -> SqlFailure:
    """The failure of a Driver option refused before anything is dialed; a secret shows no value."""
    named = option if secret else f"{option} '{shown(value)}'"
    return SqlFailure(f"{database} Driver option {named} {why}", VALIDATION)


def refuse_tls_undo(
    database: str,
    options: Mapping[str, Any],
    rules: Mapping[str, Refusal],
    *,
    secrets: frozenset[str] = frozenset(),
) -> None:
    """Raise for the first Driver option whose value a rule refuses."""
    for option, value in options.items():
        rule = rules.get(option)
        why = None if rule is None else rule(value)
        if why is not None:
            raise refused(database, option, value, why, secret=option in secrets)
