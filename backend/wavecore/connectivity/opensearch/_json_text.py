"""The one JSON reader and writer of the OpenSearch core: comments, exact decimals (REQ-3.3.2.6)."""

import json
import re
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, cast

_GAP = re.compile(r"(?:[ \t\n\r]+|//[^\n]*|/\*.*?\*/)*", re.DOTALL)
_STRING = re.compile(r'"[^"\\]*(?:\\.[^"\\]*)*"', re.DOTALL)
_BAD_ESCAPE = re.compile(r'\\(?!["\\/bfnrt]|u[0-9a-fA-F]{4})', re.DOTALL)
_NUMBER = re.compile(r"-?(?:0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?", re.ASCII)
_LITERAL = re.compile(r"true|false|null")
_LITERALS = {"true": ("boolean", True), "false": ("boolean", False), "null": ("null", None)}


class JsonTextError(Exception):
    """Text that is not one JSON value, with the 1-based line and column of the fault."""

    def __init__(self, message: str, line: int, col: int) -> None:
        super().__init__(message)
        self.message = message
        self.line = line
        self.col = col


@dataclass(frozen=True)
class JsonNode:
    """One value with its character span; objects also carry the span of each key."""

    kind: str
    value: Any
    start: int
    end: int
    keys: dict[str, tuple[int, int]] = field(default_factory=dict)


def parse(text: str) -> JsonNode:
    """The value tree of `text`, for the editor check and the suggestions."""
    reader = _Reader(text)
    node = reader.value(0)
    end = reader.skip(node.end)
    if end < len(text):
        raise reader.fault("Extra text after the JSON value", end)
    return node


def loads(text: str) -> Any:
    """The value of `text`: floats as `Decimal`, comments allowed, duplicate keys refused."""
    return _plain(parse(text))


def dumps(value: Any) -> str:
    """Compact JSON with non-ASCII text kept and each `Decimal` written as its exact digits."""
    parts: list[str] = []
    # Each entry is a value still to write, or text already written.
    waiting: list[tuple[bool, Any]] = [(False, value)]
    while waiting:
        written, item = waiting.pop()
        if written:
            parts.append(item)
        elif isinstance(item, dict | list):
            waiting.extend(reversed(_pieces(item)))
        else:
            parts.append(format(item, "f") if isinstance(item, Decimal) else _text(item))
    return "".join(parts)


def _pieces(item: dict[Any, Any] | list[Any]) -> list[tuple[bool, Any]]:
    """An object or a list in the order it is written: text (True) and values still to write."""
    opener, closer = ("{", "}") if isinstance(item, dict) else ("[", "]")
    pieces: list[tuple[bool, Any]] = [(True, opener)]
    for index, entry in enumerate(item):
        lead = "," if index else ""
        if isinstance(item, dict):
            lead, entry = f"{lead}{_text(str(entry))}:", item[entry]
        pieces += [(True, lead), (False, entry)]
    pieces.append((True, closer))
    return pieces


def _text(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


def _plain(node: JsonNode) -> Any:
    top: list[Any] = [None]
    waiting: list[tuple[Any, Any, JsonNode]] = [(top, 0, node)]
    while waiting:
        holder, place, current = waiting.pop()
        value = current.value
        if current.kind == "object":
            value = dict.fromkeys(current.value)
            waiting.extend((value, key, child) for key, child in current.value.items())
        elif current.kind == "array":
            value = [None] * len(current.value)
            waiting.extend((value, index, child) for index, child in enumerate(current.value))
        holder[place] = value
    return top[0]


class _Open:
    """A list or an object whose end is not read yet."""

    def __init__(self, kind: str, start: int) -> None:
        self.kind = kind
        self.start = start
        self.closer = "}" if kind == "object" else "]"
        self.held: list[JsonNode] = []
        self.keys: dict[str, tuple[int, int]] = {}

    def closed(self, pos: int) -> JsonNode:
        if self.kind == "array":
            return JsonNode("array", self.held, self.start, pos + 1)
        members = dict(zip(self.keys, self.held, strict=True))
        return JsonNode("object", members, self.start, pos + 1, self.keys)


class _Reader:
    def __init__(self, text: str) -> None:
        self.text = text

    def fault(self, message: str, offset: int) -> JsonTextError:
        line = self.text.count("\n", 0, offset) + 1
        return JsonTextError(message, line, offset - self.text.rfind("\n", 0, offset))

    def skip(self, pos: int) -> int:
        """The offset after any whitespace and comments at `pos`."""
        # `_GAP` ends in `*`, so it always matches, if only the empty text.
        # CodeQL exclusion: CQL-REDOS-001
        end = cast(re.Match[str], _GAP.match(self.text, pos)).end()
        if self.text.startswith("/*", end):
            raise self.fault("Unterminated comment", end)
        return end

    def at(self, pos: int, token: str) -> bool:
        return self.text.startswith(token, pos)

    def value(self, pos: int) -> JsonNode:
        """The value at `pos`; the lists and objects still open wait on a stack."""
        opened: list[_Open] = []
        while True:
            node, pos = self.begun(opened, self.skip(pos))
            if node is not None:
                node, pos = self.ended(opened, node)
                if not opened:
                    return node

    def begun(self, opened: list[_Open], pos: int) -> tuple[JsonNode | None, int]:
        """The whole value at `pos`, or None and its first entry's place once it is opened."""
        if not (self.at(pos, "{") or self.at(pos, "[")):
            leaf = self.leaf(pos)
            return leaf, leaf.end
        current = _Open("object" if self.at(pos, "{") else "array", pos)
        pos = self.skip(pos + 1)
        if self.at(pos, current.closer):
            return current.closed(pos), pos
        opened.append(current)
        return None, self.entry(current, pos)

    def ended(self, opened: list[_Open], node: JsonNode) -> tuple[JsonNode, int]:
        """Closes each list and object that ends after `node`; the last value and the next place."""
        pos = node.end
        while opened:
            current = opened[-1]
            current.held.append(node)
            pos = self.skip(node.end)
            if self.at(pos, ","):
                return node, self.entry(current, self.skip(pos + 1))
            if not self.at(pos, current.closer):
                raise self.fault(f"Expected , or {current.closer}", pos)
            node = opened.pop().closed(pos)
        return node, pos

    def entry(self, current: _Open, pos: int) -> int:
        """Where the next value of a list or an object starts, after its key in an object."""
        if current.kind == "array":
            return pos
        if not self.at(pos, '"'):
            raise self.fault("Expected a string key", pos)
        key = self.string(pos)
        if key.value in current.keys:
            raise self.fault(f'Duplicate key "{key.value}"', pos)
        pos = self.skip(key.end)
        if not self.at(pos, ":"):
            raise self.fault("Expected :", pos)
        current.keys[key.value] = (key.start, key.end)
        return pos + 1

    def leaf(self, pos: int) -> JsonNode:
        if self.at(pos, '"'):
            return self.string(pos)
        number = _NUMBER.match(self.text, pos)
        if number is not None:
            digits = number.group()
            exact = Decimal(digits) if number.lastindex else int(digits)
            return JsonNode("number", exact, pos, number.end())
        literal = _LITERAL.match(self.text, pos)
        if literal is None:
            raise self.fault("Expected a value", pos)
        kind, plain = _LITERALS[literal.group()]
        return JsonNode(kind, plain, pos, literal.end())

    def string(self, pos: int) -> JsonNode:
        # CodeQL exclusion: CQL-REDOS-001
        match = _STRING.match(self.text, pos)
        if match is None:
            raise self.fault("Unterminated string", pos)
        raw = match.group()
        bad = _BAD_ESCAPE.search(raw)
        if bad is not None:
            escape = raw[bad.start() : bad.start() + 2]
            raise self.fault(f"Invalid escape {escape}", pos + bad.start())
        return JsonNode("string", json.loads(raw, strict=False), pos, match.end())
