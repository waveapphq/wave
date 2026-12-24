"""Admin log level management endpoints (REQ-3.7.2.6, REQ-4.7.18).

The WAVE Log Level rules what the WAVE server writes to its own log, the Run Log Level what
runs write. These endpoints do NOT require admin mode.

Endpoints:
- GET /admin/log-level: Get both levels
- PUT /admin/log-level: Save either level or both, and apply them
"""

import logging
from datetime import UTC, datetime

from fastapi import APIRouter, Request
from pydantic import BaseModel

from wavecore.api.services import log_level

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin", tags=["Admin"])

_TZ_UTC_SUFFIX = "+00:00"


class LogLevelRequest(BaseModel):
    """Request body for setting the levels; one left out stays as it is."""

    level: str | None = None
    """WAVE Log Level: DEBUG, INFO, WARN, ERROR, or FATAL."""
    run_level: str | None = None
    """Run Log Level: DEBUG, INFO, WARN, ERROR, or FATAL."""


class LogLevelResponse(BaseModel):
    """Response body for log level operations."""

    level: str
    """Current WAVE Log Level."""
    run_level: str
    """Current Run Log Level."""
    timestamp: str
    """ISO 8601 timestamp of the response."""


def _current_response() -> LogLevelResponse:
    from wavecore.core.logging.formatter import get_log_level as get_level

    timestamp = datetime.now(UTC).isoformat().replace(_TZ_UTC_SUFFIX, "Z")
    return LogLevelResponse(level=get_level(), run_level=log_level.run_level(), timestamp=timestamp)


@router.get("/log-level")
async def get_log_level(request: Request) -> LogLevelResponse:
    """Get the WAVE Log Level and the Run Log Level.

    This endpoint does NOT require admin mode.

    Returns:
        LogLevelResponse with both levels.
    """
    return _current_response()


@router.put("/log-level")
async def set_log_level_endpoint(request: Request, body: LogLevelRequest) -> LogLevelResponse:
    """Save the given levels to the config file in one write, then apply them.

    A run in progress outside the Workbench keeps the level it started with.
    This endpoint does NOT require admin mode.

    Args:
        body: LogLevelRequest with the desired levels.

    Returns:
        LogLevelResponse with both levels.

    Raises:
        ValidationException 400: If level is invalid.
    """
    log_level.save(body.level, body.run_level)
    saved = _current_response()
    logger.info("WAVE Log Level %s, Run Log Level %s", saved.level, saved.run_level)
    return saved
