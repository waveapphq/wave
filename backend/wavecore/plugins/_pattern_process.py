"""WAVE's side of the process that matches the patterns a user wrote (REQ-3.3.1.2).

A match holds the whole interpreter it runs in, so on the WAVE host it runs in a process of its
own. The process starts at the first pattern of the Block that holds it, serves all of that
Block's patterns and is gone when the Block ends.
"""

import json
import os
import re
import subprocess
import sys
import threading
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path
from typing import IO, cast

from wavecore.plugins import _process_group
from wavecore.plugins._local_process import WATCHDOG_PATH
from wavecore.plugins._user_patterns import compile_user_pattern

_WORKER_PATH = Path(__file__).with_name("_pattern_process_worker.py")


class PatternProcessEnded(Exception):
    """The process went away before it answered, as it does when its Block is stopped."""

    def __init__(self) -> None:
        super().__init__("The pattern process ended before the match did")


class MatchNeedsThread(Exception):
    """Work under way on the event loop has come to a pattern, so it starts over in a thread."""


@dataclass
class _LoopWork:
    """Work that stays on the event loop, and whether it has come to a pattern."""

    came_to_pattern: bool = False


@dataclass(frozen=True)
class _Worker:
    """The running process; the watchdog ends it once WAVE's end of the lifeline is gone."""

    process: subprocess.Popen[bytes]
    lifeline: IO[bytes]

    @classmethod
    def start(cls) -> "_Worker":
        watched, kept = os.pipe()
        lifeline = open(kept, "wb", buffering=0)
        # WAVE reads the answers, never the exit code the watchdog reports.
        status = os.open(os.devnull, os.O_WRONLY)
        watchdog = [sys.executable, "-I", str(WATCHDOG_PATH), str(watched), str(status)]
        try:
            process = _process_group.launch(
                [*watchdog, sys.executable, "-I", str(_WORKER_PATH)],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                pass_fds=(watched, status),
            )
        finally:
            os.close(watched)
            os.close(status)
        return cls(process, lifeline)

    def exchange(self, request: bytes) -> bytes:
        """The answer line; empty once the process is gone."""
        requests = cast(IO[bytes], self.process.stdin)
        try:
            requests.write(request)
            requests.flush()
        except BrokenPipeError:
            return b""
        return cast(IO[bytes], self.process.stdout).readline()

    def wait_until_gone(self) -> None:
        """Return once nothing holds the output any more and the watchdog is reaped."""
        self.process.communicate()
        self.lifeline.close()


class PatternProcess:
    """One Block's pattern process, started at its first pattern."""

    def __init__(self) -> None:
        self._turn = threading.Lock()
        self._groups = _process_group.HeldGroups()
        self._worker: _Worker | None = None

    def first_match(self, patterns: Sequence[str], texts: Sequence[str]) -> tuple[int, int] | None:
        """The indexes of the first text any pattern matches and of that pattern."""
        request = json.dumps([patterns, texts]).encode() + b"\n"
        with self._turn:
            answer = b"" if self._groups.stopped else self._running().exchange(request)
        if not answer:
            raise PatternProcessEnded()
        found = json.loads(answer)
        return None if found is None else (found[0], found[1])

    def close(self) -> None:
        """End the process, in the middle of a match too, and wait until it is gone."""
        self._groups.stop()
        # The kill ends an exchange under way, so its thread leaves its turn at once.
        with self._turn:
            if self._worker is not None:
                self._worker.wait_until_gone()

    def _running(self) -> _Worker:
        if self._worker is None:
            self._worker = _Worker.start()
            self._groups.hold(self._worker.process)
        return self._worker


_HELD: ContextVar[PatternProcess | None] = ContextVar("wave_pattern_process", default=None)
_ON_LOOP: ContextVar[_LoopWork | None] = ContextVar("wave_match_on_loop", default=None)


def without_matching[T](work: Callable[[], T]) -> T:
    """Run work that stays on the event loop unless it comes to a pattern (MatchNeedsThread)."""
    on_loop = _LoopWork()
    token = _ON_LOOP.set(on_loop)
    try:
        return work()
    except Exception:
        # An expression around the pattern words the signal as a failure of its own.
        if on_loop.came_to_pattern:
            raise MatchNeedsThread() from None
        raise
    finally:
        _ON_LOOP.reset(token)


@contextmanager
def holding_patterns() -> Iterator[PatternProcess]:
    """A pattern process of its own for the Block, or the evaluation outside a run, inside."""
    process = PatternProcess()
    token = _HELD.set(process)
    try:
        yield process
    finally:
        _HELD.reset(token)
        process.close()


@contextmanager
def pattern_process() -> Iterator[PatternProcess]:
    """The pattern process of the Block under way, else one that ends with the work inside."""
    held = _HELD.get()
    if held is not None:
        yield held
        return
    with holding_patterns() as own:
        yield own


def pattern_matches(pattern: str, text: str) -> bool:
    """Whether the pattern is found in the text; one that does not compile raises ``re.error``."""
    re.compile(pattern)
    on_loop = _ON_LOOP.get()
    if on_loop is not None:
        on_loop.came_to_pattern = True
        raise MatchNeedsThread()
    return _found(pattern, text)


def _found(pattern: str, text: str) -> bool:
    with pattern_process() as process:
        return process.first_match([pattern], [text]) is not None


class ProcessPattern:
    """A user's pattern whose searches run in the pattern process."""

    def __init__(self, text: str) -> None:
        self._text = compile_user_pattern(text).pattern

    def search(self, text: str) -> bool:
        return _found(self._text, text)
