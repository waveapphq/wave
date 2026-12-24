"""The WAVE Log Level and the Run Log Level, as WAVE starts and as Settings saves (REQ-4.7.18)."""

import os
from typing import Final

from wavecore.api.config import ConfigValidationError, get_config, instance_settings
from wavecore.api.exceptions import ValidationException
from wavecore.core.logging import formatter

ENV_VAR: Final[str] = "WAVE_LOG_LEVEL"


def _configured_level() -> str:
    """The running config's level by its canonical name."""
    return formatter.canonical_level(get_config().logging.level)


def startup_level() -> str:
    """The level WAVE starts with: the environment's when set, else the config file's."""
    named = os.environ.get(ENV_VAR)
    if not named:
        return _configured_level()
    try:
        return formatter.canonical_level(named)
    except formatter.InvalidLogLevelError as error:
        allowed = ", ".join(instance_settings.LOG_LEVELS)
        raise ConfigValidationError(f"{ENV_VAR} must be one of {allowed}: {named}") from error


def apply_startup_level() -> None:
    """Put the startup level in force."""
    formatter.set_log_level(startup_level())


def run_level() -> str:
    """The Run Log Level: the lowest level a run's lines are written at."""
    return formatter.canonical_level(get_config().logging.run_level)


def _canonical(level: str) -> str:
    try:
        return formatter.canonical_level(level)
    except formatter.InvalidLogLevelError as error:
        raise ValidationException(str(error)) from None


def save(level: str | None = None, run_level: str | None = None) -> str:
    """Write the changed levels to the config file in one write, then put them in force; the
    WAVE Log Level in force."""
    given = {"level": level, "run_level": run_level}
    named = {name: _canonical(value) for name, value in given.items() if value is not None}
    stored = get_config().logging
    changes = {
        f"logging.{name}": value
        for name, value in named.items()
        if value != formatter.canonical_level(getattr(stored, name))
    }
    if changes:
        get_config().save(changes)
    if "level" in named:
        formatter.set_log_level(named["level"])
    return formatter.get_log_level()
