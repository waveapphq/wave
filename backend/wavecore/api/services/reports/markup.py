"""The one way text gets into a report: escaped, unless it is WAVE's own markup (REQ-3.7.2.1)."""

from collections.abc import Iterable
from html import escape


class Markup(str):
    """Text that is WAVE's own markup and is placed as it is; any other value is escaped."""

    __slots__ = ()


def _placed(value: object) -> str:
    return value if isinstance(value, Markup) else escape(str(value))


def markup(template: str, **values: object) -> Markup:
    """The template, which is WAVE's own, with each ``{name}`` filled in by its value."""
    return Markup(template.format(**{name: _placed(value) for name, value in values.items()}))


def joined(separator: str, parts: Iterable[object]) -> Markup:
    """The parts one after the other, with WAVE's own separator between them."""
    return Markup(separator.join(_placed(part) for part in parts))
