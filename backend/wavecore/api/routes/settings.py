"""The log level and the secret-reveal flags (REQ-3.7.2.6, REQ-4.7.18, REQ-3.1.3.17).

They are settings of the instance, so they answer with or without admin mode.

Endpoints:
- GET /settings/log-level: Get the current backend log level
- PUT /settings/log-level: Save the backend log level and apply it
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
    """Request body for setting log level."""

    level: str
    """Log level: DEBUG, INFO, WARN, ERROR, or FATAL."""


class LogLevelResponse(BaseModel):
    """Response body for log level operations."""

    level: str
    """Current log level."""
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


@router.get("/log-level")
async def get_log_level() -> LogLevelResponse:
    """Get the current backend log level."""
    return LogLevelResponse(level=current_log_level(), timestamp=_timestamp())


@router.put("/log-level")
async def set_log_level(body: LogLevelRequest) -> LogLevelResponse:
    """Save the backend log level to the config file, then apply it to the server log."""
    new_level = log_level.save(body.level)
    logger.info("Log level changed to %s", new_level)
    return LogLevelResponse(level=new_level, timestamp=_timestamp())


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
