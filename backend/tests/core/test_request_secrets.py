"""The secret values a request names, which its server log lines hide (REQ-6.4.1)."""

import contextvars

from wavecore.core.logging.request_secrets import (
    collect_request_secrets,
    is_request_secret,
    note_request_secret,
)

VALUE = "Sw0rdfish-61"


def _noted_in_a_request() -> bool:
    collect_request_secrets()
    note_request_secret(VALUE)
    return is_request_secret(VALUE)


def _noted_outside_a_request() -> bool:
    note_request_secret(VALUE)
    return is_request_secret(VALUE)


def test_a_value_noted_outside_a_request_does_nothing() -> None:
    # An empty context is code no request started, such as a scheduled task.
    assert contextvars.Context().run(_noted_in_a_request) is True
    assert contextvars.Context().run(_noted_outside_a_request) is False
