"""The defaults of the Workbench's runtime and console options (REQ-4.7.17)."""

from collections.abc import Mapping
from typing import Any, Final

from wavecore.api.config import get_config

_GROUPS: Final[tuple[str, ...]] = ("runtime_options", "console")


def current() -> dict[str, dict[str, Any]]:
    """Every default in force, by group."""
    return {group: get_config().section(f"workbench.{group}") for group in _GROUPS}


def save(values: Mapping[str, Mapping[str, Any]]) -> None:
    """Write the given options that differ from the ones in force, in one write."""
    in_force = current()
    changes = {
        f"workbench.{group}.{option}": value
        for group, options in values.items()
        for option, value in options.items()
        if value != in_force[group][option]
    }
    if changes:
        get_config().save(changes)
