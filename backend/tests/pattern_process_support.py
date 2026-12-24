"""Slow patterns, the pattern processes WAVE starts and a watch on the main loop."""

import asyncio
import os
import subprocess
import time
from collections.abc import Callable, Generator, Sequence
from contextlib import suppress
from pathlib import Path
from types import TracebackType
from typing import Any

import pytest

from wavecore.core.table import Table
from wavecore.plugins._process_group import kill_group

# Backtracks on every split of the letters, because the last character never matches.
SLOW_PATTERN = "(a+)+$"
# Matching takes a second or more, and ends.
SLOW_TEXT = "a" * 25 + "!"
# Matching outlasts every wait in these tests.
ENDLESS_TEXT = "a" * 40 + "!"
WORKER_FILE = "_pattern_process_worker.py"
# CPU ticks a worker only reaches while it matches; starting takes two or three.
_MATCHING_TICKS = 15


class ProcessState:
    """One /proc/<pid>/stat line."""

    def __init__(self, line: str) -> None:
        self.pid = int(line.split(" ", 1)[0])
        fields = line.rpartition(")")[2].split()
        self.state = fields[0]
        self.parent = int(fields[1])
        self.group = int(fields[2])
        self.cpu_ticks = int(fields[11]) + int(fields[12])


def live_processes() -> list[ProcessState]:
    """Every process that still runs; one that only waits to be reaped has ended."""
    found = []
    for path in Path("/proc").glob("[0-9]*/stat"):
        with suppress(FileNotFoundError, ProcessLookupError):
            process = ProcessState(path.read_text(encoding="utf-8", errors="replace"))
            if process.state not in "ZX":
                found.append(process)
    return found


def group_members(group: int) -> list[ProcessState]:
    return [process for process in live_processes() if process.group == group]


def command_line(pid: int) -> str:
    try:
        return Path(f"/proc/{pid}/cmdline").read_bytes().replace(b"\0", b" ").decode()
    except (FileNotFoundError, ProcessLookupError):
        return ""


class PatternProcesses:
    """The pattern processes this test process started, by the id of their group."""

    def __init__(self) -> None:
        self.groups: list[int] = []
        self.commands: list[list[str]] = []

    def running(self) -> list[int]:
        return [group for group in self.groups if group_members(group)]

    def matching(self) -> list[int]:
        """The groups in which a match is under way, told by the CPU time they used."""
        return [
            group
            for group in self.groups
            if any(process.cpu_ticks >= _MATCHING_TICKS for process in group_members(group))
        ]

    def unreaped(self) -> list[int]:
        """The groups whose leader WAVE never waited for."""
        return [group for group in self.groups if Path(f"/proc/{group}").exists()]


@pytest.fixture
def pattern_processes(
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[PatternProcesses, None, None]:
    """Record every pattern process this test starts, and end what a failed test leaves."""
    started = PatternProcesses()

    class RecordingPopen(subprocess.Popen[Any]):
        def __init__(self, args: Any, *rest: Any, **settings: Any) -> None:
            super().__init__(args, *rest, **settings)
            command = [args] if isinstance(args, str) else [str(part) for part in args]
            if any(part.endswith(WORKER_FILE) for part in command):
                started.groups.append(self.pid)
                started.commands.append(command)

    for name in [key for key in os.environ if key.startswith("COV_CORE_")]:
        monkeypatch.delenv(name)
    monkeypatch.setattr(subprocess, "Popen", RecordingPopen)
    yield started
    for group in started.running():
        kill_group(group)


async def until(what: str, reached: Callable[[], Any], seconds: float = 10.0) -> None:
    """Wait until ``reached`` answers true; name ``what`` never came when it does not."""
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if reached():
            return
        await asyncio.sleep(0.01)
    raise AssertionError(f"never happened: {what}")


async def until_matching(processes: PatternProcesses, count: int = 1) -> None:
    await until(f"{count} slow matches under way", lambda: len(processes.matching()) >= count)


class LoopWatch:
    """Another task on the main loop, and the longest it was held up."""

    def __init__(self) -> None:
        self.longest_wait = 0.0
        self.elapsed = 0.0

    async def _tick(self) -> None:
        last = time.monotonic()
        try:
            while True:
                await asyncio.sleep(0.005)
                now = time.monotonic()
                self.longest_wait = max(self.longest_wait, now - last)
                last = now
        finally:
            self.longest_wait = max(self.longest_wait, time.monotonic() - last)

    async def __aenter__(self) -> "LoopWatch":
        self._task = asyncio.create_task(self._tick())
        await asyncio.sleep(0)
        self._started = time.monotonic()
        return self

    async def __aexit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        trace: TracebackType | None,
    ) -> None:
        self.elapsed = time.monotonic() - self._started
        self._task.cancel()
        with suppress(asyncio.CancelledError):
            await self._task

    def kept_running(self) -> bool:
        """Whether the other task never waited for as much as a third of the slow match."""
        return self.longest_wait < self.elapsed / 3


def rows(*texts: str) -> Table:
    """A table with one text column."""
    return Table.from_list([{"text": text} for text in texts])


def matching_rows(table: str = "rows", pattern: str = SLOW_PATTERN) -> str:
    """An expression that counts the rows whose text matches the pattern."""
    return f"{table}.filter('text').matches_regex({pattern!r}).row_count()"


def regex_check(variable: str, pattern: str = SLOW_PATTERN) -> dict[str, Any]:
    """A "matches regex" check row, as the config window stores it."""
    return {
        "id": "check-1",
        "type": "literal",
        "variable": variable,
        "value_type": "string",
        "operator": "matches_regex",
        "reference_value": pattern,
        "reference_is_expression": False,
    }


def regex_filter(pattern: str = SLOW_PATTERN) -> dict[str, Any]:
    """A CSV or Excel filter on the text column, as the config window stores it."""
    return {
        "id": "filter-1",
        "column": {"mode": "name", "value": "text"},
        "asType": "string",
        "conditions": [regex_check("_cell", pattern)],
    }


def shell_lines(lines: Sequence[str], after: str = "") -> str:
    """A shell script that prints the lines, then runs ``after``."""
    return "\n".join([*(f"echo '{line}'" for line in lines), after]) + "\n"
