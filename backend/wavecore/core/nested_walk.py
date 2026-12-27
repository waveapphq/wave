"""Walks over data a person can nest to any depth, each on a list of its own, never by recursion."""

import json
from collections import deque
from collections.abc import Callable, Generator, Iterable, Iterator
from typing import Any, NamedTuple

# A step hands out the arguments of each child's step and gets that child's result back.
type Step[T] = Generator[tuple[Any, ...], Any, T]


class Below(NamedTuple):
    """The arguments of the step whose findings come next in a walk in order."""

    place: tuple[Any, ...]


def run_walk[T](step: Callable[..., Step[T]], *root: Any) -> T:
    """The root's result; each result a step waits for is worked out by a step of its own."""
    steps = [step(*root)]
    result: Any = None
    while steps:
        try:
            child = steps[-1].send(result)
        except StopIteration as done:
            steps.pop()
            result = done.value
        else:
            steps.append(step(*child))
            result = None
    root_result: T = result
    return root_result


def walk_in_order[T](step: Callable[..., Iterator[T | Below]], *root: Any) -> Iterator[T]:
    """Everything the steps find; a `Below` puts another step's findings in its place."""
    steps = [step(*root)]
    while steps:
        found = next(steps[-1], None)
        if found is None:
            steps.pop()
        elif isinstance(found, Below):
            steps.append(step(*found.place))
        else:
            yield found


def visit_in_order(step: Callable[..., Iterator[Below]], *root: Any) -> None:
    """A walk in order whose steps act on what they meet and find nothing."""
    deque(walk_in_order(step, *root), maxlen=0)


def map_nested(
    value: Any,
    form: Callable[[Any], Any],
    *,
    key_form: Callable[[Any], Any] | None = None,
    through: tuple[type, ...] = (dict, list),
) -> Any:
    """A copy of nested maps and lists. `form` gives what stands for a value; a map or a list it
    gives back unchanged is walked into, its keys as `key_form` writes them."""
    top: list[Any] = [None]
    waiting: list[tuple[Any, Any, Any]] = [(top, 0, value)]
    while waiting:
        holder, place, item = waiting.pop()
        made = form(item)
        if made is item and isinstance(item, through):
            slots: Iterable[Any]
            if isinstance(made, dict):
                slots = list(made) if key_form is None else [key_form(key) for key in made]
                children, made = list(made.values()), dict.fromkeys(slots)
            else:
                children, slots = made, range(len(made))
                made = [None] * len(made)
            entries = zip(slots, children, strict=True)
            waiting.extend(reversed([(made, slot, child) for slot, child in entries]))
        holder[place] = made
    return top[0]


def json_text(
    value: Any,
    leaf: Callable[[Any], str],
    *,
    opened: Callable[[Any], Any] = lambda item: item,
    key_text: Callable[[Any], str] = str,
    space: str = "",
) -> str:
    """Nested maps and lists as JSON text. `opened` turns a value such as a table into the map or
    list it is written as, `leaf` writes every other value, `space` follows each comma and colon."""
    parts: list[str] = []
    waiting: list[tuple[bool, Any]] = [(False, value)]
    while waiting:
        written, item = waiting.pop()
        if written:
            parts.append(item)
            continue
        item = opened(item)
        if not isinstance(item, dict | list):
            parts.append(leaf(item))
            continue
        waiting.extend(reversed(_pieces(item, key_text, space)))
    return "".join(parts)


def _pieces(
    item: dict[Any, Any] | list[Any], key_text: Callable[[Any], str], space: str
) -> list[tuple[bool, Any]]:
    """A map or a list in the order it is written: text (True) and values still to write."""
    opener, closer = ("{", "}") if isinstance(item, dict) else ("[", "]")
    pieces: list[tuple[bool, Any]] = [(True, opener)]
    for index, entry in enumerate(item):
        lead = f",{space}" if index else ""
        if isinstance(item, dict):
            lead += f"{json.dumps(key_text(entry), ensure_ascii=False)}:{space}"
            entry = item[entry]
        pieces += [(True, lead), (False, entry)]
    pieces.append((True, closer))
    return pieces


def find_cycle(
    start: str,
    links: Callable[[str], Iterable[str]],
    visited: set[str],
    on_path: set[str],
    path: list[str],
) -> list[str] | None:
    """The first circle met from start, its first name again at the end, or None. `visited` grows
    with each name read; `path` and `on_path` hold the names on the way."""
    waiting: list[Iterator[str]] = [iter((start,))]
    while waiting:
        name = next(waiting[-1], None)
        if name is None:
            waiting.pop()
            if waiting:
                on_path.discard(path.pop())
        elif name in on_path:
            on_path.difference_update(path)
            return [*path[path.index(name) :], name]
        elif name not in visited:
            visited.add(name)
            on_path.add(name)
            path.append(name)
            waiting.append(iter(links(name)))
    return None
