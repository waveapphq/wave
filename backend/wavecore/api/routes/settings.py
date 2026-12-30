"""The two log levels and the secret-reveal flags (REQ-3.7.2.6, REQ-4.7.18, REQ-3.1.3.17).

They are settings of the instance, so they answer with or without admin mode. The WAVE Log Level
rules what the WAVE server writes to its own log, the Run Log Level what runs write.

Endpoints:
- GET /settings/log-level: Get both levels
- PUT /settings/log-level: Save either level or both, and apply them
- GET /settings/secret-masking: Get the system-wide secret-reveal flags
- PUT /settings/secret-masking: Save any subset of the flags
"""

import logging
from datetime import UTC, datetime

from fastapi import APIRouter
from pydantic import BaseModel

import wavecore.core.secrets.masking_settings as masking_settings
from wavecore.api.services import log_level
from wavecore.core.logging.formatter import get_log_level as current_log_level

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/settings", tags=["Settings"])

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


class SecretMaskingRequest(BaseModel):
    """Partial update of the reveal flags (omitted fields stay unchanged)."""

    run_output: bool | None = None
    test_variables: bool | None = None
    shared_variables: bool | None = None
    credential_inputs: bool | None = None


class SecretMaskingResponse(BaseModel):
    """Current reveal-flag state with a response timestamp."""

    run_output: bool
    test_variables: bool
    shared_variables: bool
    credential_inputs: bool
    timestamp: str


def _timestamp() -> str:
    return datetime.now(UTC).isoformat().replace(_TZ_UTC_SUFFIX, "Z")


def _current_levels() -> LogLevelResponse:
    return LogLevelResponse(
        level=current_log_level(), run_level=log_level.run_level(), timestamp=_timestamp()
    )


@router.get("/log-level")
async def get_log_level() -> LogLevelResponse:
    """Get the WAVE Log Level and the Run Log Level."""
    return _current_levels()


@router.put("/log-level")
async def set_log_level(body: LogLevelRequest) -> LogLevelResponse:
    """Save the given levels to the config file in one write, then apply them.

    A run in progress outside the Workbench keeps the level it started with.
    """
    log_level.save(body.level, body.run_level)
    saved = _current_levels()
    logger.info("WAVE Log Level %s, Run Log Level %s", saved.level, saved.run_level)
    return saved


def _current_flags() -> SecretMaskingResponse:
    return SecretMaskingResponse(timestamp=_timestamp(), **masking_settings.get_reveal_settings())


@router.get("/secret-masking")
async def get_secret_masking() -> SecretMaskingResponse:
    """Return the current system-wide secret-reveal flags."""
    return _current_flags()


@router.put("/secret-masking")
async def set_secret_masking(body: SecretMaskingRequest) -> SecretMaskingResponse:
    """Set any subset of the system-wide secret-reveal flags."""
    masking_settings.set_reveal_settings(
        run_output=body.run_output,
        test_variables=body.test_variables,
        shared_variables=body.shared_variables,
        credential_inputs=body.credential_inputs,
    )
    return _current_flags()
