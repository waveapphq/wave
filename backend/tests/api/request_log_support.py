"""What the server log says of a request's body, read back from its DEBUG lines (REQ-5.2.3.5)."""

import json
import logging
import re
from typing import Any

HIDDEN = "***REDACTED***"

_REQUEST_BODY_LINE = re.compile(r"^\[[0-9a-f]{8}\]   req body: (.*)$", re.DOTALL)


def request_bodies(records: list[logging.LogRecord]) -> list[Any]:
    """The request bodies the log holds, in the order they were written."""
    lines = [_REQUEST_BODY_LINE.match(record.getMessage()) for record in records]
    return [json.loads(line.group(1)) for line in lines if line]


def everything_logged(records: list[logging.LogRecord]) -> str:
    """Every record's text and traceback."""
    formatter = logging.Formatter()
    return "\n".join(formatter.format(record) for record in records)
