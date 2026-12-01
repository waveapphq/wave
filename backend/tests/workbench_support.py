"""A stand-in for the launcher of workbench runs, ``asyncio.create_task``."""

import inspect
from typing import Any
from unittest.mock import DEFAULT


def drop_run(launched: Any, *_args: Any, **_kwargs: Any) -> Any:
    """Close the run's coroutine, never scheduled; the mock's own return_value is the answer."""
    if inspect.iscoroutine(launched):
        launched.close()
    return DEFAULT
