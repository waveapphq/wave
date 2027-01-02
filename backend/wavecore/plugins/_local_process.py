"""The runtime core Shell Script and Shell Exec share (REQ-3.4.1.1, REQ-3.4.1.18).

One launch under the watchdog: stream both pipes as lines, keep a capped tail of
each, and stop on a pattern match or the deadline (SHRUN-12, SHRUN-13, SHRUN-15).
A pattern match terminates the group so the shell may run its exit handler, then
kills it once the grace has passed; the deadline and a cancel kill it at once, and a
cancel hands what the program printed to on_stop before it reaches the caller. The
core builds no block message; _local_process_common.judge_outcome reads the outcome.

Lines of both streams wait in one queue for their match, which the caller supplies: a slow
one holds up neither the reading nor, on WAVE, the event loop (REQ-3.3.1.2).
"""

import asyncio
import os
import re
import select
import sys
from collections.abc import Awaitable, Callable, Sequence
from contextlib import suppress
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from wavecore.plugins import _process_group

WATCHDOG_PATH = Path(__file__).with_name("_local_process_watchdog.py")
TAIL_CAP = 16 * 1024 * 1024
FLUSH_RUN = 1024 * 1024
READ_SIZE = 65536
# The first TERM waits for the shell to fork the command after the matched line, or that
# command is born without it; the second catches a fork that was late; then the kill.
PATTERN_STOP_SETTLE = 0.05
PATTERN_STOP_NUDGE = 0.25
PATTERN_STOP_GRACE = 2.0
# Once the watchdog has ended; a program in a session of its own may keep the pipes open.
PIPE_CLOSE_GRACE = 1.0
# How many reads wait for their match before the program itself has to wait.
QUEUED_READS = 256
MATCH_LINE_LIMIT = 200
STOPPED_EXIT_CODE = 137
PASS_MATCH = "Output matched the pass pattern"

# The first line that matches and what it stops the run with, "fail" or "pass".
Match = tuple[int, str]


@dataclass(frozen=True)
class Patterns:
    """The Block's two patterns; a line that matches both fails."""

    pass_re: re.Pattern[str] | None
    fail_re: re.Pattern[str] | None

    def armed(self) -> list[tuple[str, re.Pattern[str]]]:
        """What each set pattern stops the run with, in the order a line is matched."""
        both = (("fail", self.fail_re), ("pass", self.pass_re))
        return [(stop, pattern) for stop, pattern in both if pattern is not None]


# Finds the first match among lines within the seconds left; a run out raises TimeoutError.
Matching = Callable[[Patterns, Sequence[str], float], Awaitable[Match | None]]


def _first_found(patterns: Patterns, lines: Sequence[str]) -> Match | None:
    for index, line in enumerate(lines):
        for stop, pattern in patterns.armed():
            if pattern.search(line):
                return index, stop
    return None


def match_here(
    patterns: Patterns, lines: Sequence[str], seconds: float
) -> asyncio.Future[Match | None]:
    """Match in this process, for a caller that has a process of its own."""
    answer: asyncio.Future[Match | None] = asyncio.get_running_loop().create_future()
    answer.set_result(_first_found(patterns, lines))
    return answer


@dataclass(frozen=True)
class LaunchSpec:
    argv: list[str]
    cwd: str
    env: dict[str, str]
    timeout: float
    stream_output: bool
    secret_streams: frozenset[str]
    pass_re: re.Pattern[str] | None
    fail_re: re.Pattern[str] | None
    logger: Any | None
    matching: Matching = match_here


@dataclass(frozen=True)
class ProcessOutcome:
    stdout: str
    stderr: str
    exit_code: int
    ended_on_own: bool
    stop: str | None
    match_line: str | None
    match_stream: str | None
    start_error: str | None


@dataclass
class _StreamState:
    """The capped tail of one stream, what fell off its front, and the unfinished line."""

    tail: bytearray = field(default_factory=bytearray)
    dropped: int = 0
    pending: bytes = b""

    def keep(self, chunk: bytes) -> None:
        self.tail += chunk
        excess = len(self.tail) - TAIL_CAP
        if excess > 0:
            del self.tail[:excess]
            self.dropped += excess

    def text(self) -> str:
        return self.tail.decode("utf-8", errors="replace")


class _Output:
    """The read ends of both output pipes, which WAVE closes whoever still holds a write end."""

    def __init__(self, stdout_fd: int, stderr_fd: int) -> None:
        self.pipes = {
            "stdout": open(stdout_fd, "rb", buffering=0),
            "stderr": open(stderr_fd, "rb", buffering=0),
        }
        self.transports: list[asyncio.ReadTransport] = []

    async def reader(self, stream: str) -> asyncio.StreamReader:
        reader = asyncio.StreamReader()
        transport, _ = await asyncio.get_running_loop().connect_read_pipe(
            lambda: asyncio.StreamReaderProtocol(reader), self.pipes[stream]
        )
        self.transports.append(transport)
        return reader

    def close(self) -> None:
        for transport in self.transports:
            transport.close()
        for pipe in self.pipes.values():
            pipe.close()


def match_message(prefix: str, line: str | None, stream: str | None, secret: frozenset[str]) -> str:
    """The prefix alone for a secret stream; otherwise the prefix and the line cut short."""
    if stream in secret:
        return prefix
    return f"{prefix}: {(line or '')[:MATCH_LINE_LIMIT]}"


class _Halt:
    """What ended the run early; the first stop wins."""

    def __init__(self, pgid: int, status_fd: int, spec: LaunchSpec) -> None:
        self.pgid = pgid
        self.status_fd = status_fd
        self.spec = spec
        self.stop: str | None = None
        self.match_line: str | None = None
        self.match_stream: str | None = None
        self.terminated = False
        self.timers: list[asyncio.TimerHandle] = []
        self.matching: asyncio.Future[Match | None] | None = None
        self.failure: Exception | None = None

    def time_out(self) -> None:
        self._end("timeout")

    def fail(self, failure: Exception) -> None:
        """End a run whose lines can no longer be matched."""
        self.failure = failure
        self._end("broken")

    def _end(self, stop: str) -> None:
        self.stop = self.stop or stop
        _kill_group(self.pgid)
        self._end_match()

    def _end_match(self) -> None:
        if self.matching is not None:
            self.matching.cancel()

    def matched(self, stop: str, line: str, stream: str) -> None:
        self.stop, self.match_line, self.match_stream = stop, line, stream
        if stop == "pass" and self.spec.logger is not None:
            self.spec.logger.info(match_message(PASS_MATCH, line, stream, self.spec.secret_streams))
        if _status_ready(self.status_fd):
            return
        self.terminated = True
        loop = asyncio.get_running_loop()
        self.timers = [
            loop.call_later(PATTERN_STOP_SETTLE, _process_group.terminate_group, self.pgid),
            loop.call_later(
                PATTERN_STOP_SETTLE + PATTERN_STOP_NUDGE, _process_group.terminate_group, self.pgid
            ),
            loop.call_later(PATTERN_STOP_SETTLE + PATTERN_STOP_GRACE, _kill_group, self.pgid),
        ]

    def settle(self) -> None:
        for timer in self.timers:
            timer.cancel()

    def abort(self) -> None:
        """End the group at once, whatever stop was under way."""
        _kill_group(self.pgid)
        self.settle()
        self.stop, self.match_line, self.match_stream = "cancel", None, None
        self._end_match()


def _timeout_errors() -> tuple[type[BaseException], ...]:
    """asyncio.TimeoutError is its own class below Python 3.11, the bundle's interpreter floor."""
    return (TimeoutError, asyncio.TimeoutError)


def _kill_group(pgid: int) -> None:
    _process_group.kill_group(pgid)


def _status_ready(fd: int) -> bool:
    """True once the watchdog has written the program's own exit (or has gone)."""
    return bool(select.select([fd], [], [], 0)[0])


def _read_status(fd: int) -> tuple[bool, int, str | None]:
    """(ended on its own, exit code, spawn error) from the watchdog's status line."""
    data = b""
    while chunk := os.read(fd, 4096):
        data += chunk
    line = data.decode("utf-8", errors="replace").removesuffix("\n")
    if line.startswith("exit "):
        return True, int(line[5:]), None
    if line.startswith("spawn-error "):
        return False, -1, line[12:]
    return False, STOPPED_EXIT_CODE, None


@dataclass(frozen=True)
class _Line:
    text: str
    stream: str

    @classmethod
    def read(cls, raw: bytes, stream: str) -> "_Line":
        return cls(raw.removesuffix(b"\r").decode("utf-8", errors="replace"), stream)


class _Lines:
    """The lines of both streams, one entry per read, in the order they arrived."""

    def __init__(self) -> None:
        self._reads: asyncio.Queue[list[_Line] | None] = asyncio.Queue(QUEUED_READS)
        self.unmatched = 0

    async def add(self, lines: list[_Line]) -> None:
        self.unmatched += 1
        await self._reads.put(lines)

    async def end(self) -> None:
        await self._reads.put(None)

    async def next(self) -> list[_Line] | None:
        return await self._reads.get()

    def full(self) -> bool:
        return self._reads.full()


def _shown(line: _Line, spec: LaunchSpec) -> bool:
    return spec.logger is not None and spec.stream_output and line.stream not in spec.secret_streams


def _show(line: _Line, spec: LaunchSpec) -> None:
    if spec.logger is not None and _shown(line, spec):
        (spec.logger.info if line.stream == "stdout" else spec.logger.warn)(line.text)


async def _read_stream(output: _Output, state: _StreamState, stream: str, lines: _Lines) -> None:
    reader = await output.reader(stream)
    while chunk := await reader.read(READ_SIZE):
        state.keep(chunk)
        *ended, state.pending = (state.pending + chunk).split(b"\n")
        if len(state.pending) >= FLUSH_RUN:
            ended.append(state.pending)
            state.pending = b""
        await lines.add([_Line.read(raw, stream) for raw in ended])
    if state.pending:
        await lines.add([_Line.read(state.pending, stream)])
        state.pending = b""


async def _read_output(output: _Output, states: dict[str, _StreamState], queued: _Lines) -> None:
    await asyncio.gather(
        *(_read_stream(output, state, stream, queued) for stream, state in states.items())
    )


async def _first_match(lines: list[_Line], spec: LaunchSpec, halt: _Halt, left: float) -> None:
    """Match the lines in their order; whatever ends the run ends a match under way."""
    patterns = Patterns(spec.pass_re, spec.fail_re)
    if halt.stop is not None or not patterns.armed():
        return
    halt.matching = asyncio.ensure_future(
        spec.matching(patterns, [line.text for line in lines], left)
    )
    try:
        await asyncio.wait({halt.matching})
    finally:
        halt.matching.cancel()
    if halt.matching.cancelled():
        return
    try:
        found = halt.matching.result()
    except _timeout_errors():
        halt.time_out()
        return
    except Exception as exc:
        halt.fail(exc)
        return
    if found is not None and halt.stop is None:
        line = lines[found[0]]
        halt.matched(found[1], line.text, line.stream)


async def _match_lines(queued: _Lines, spec: LaunchSpec, halt: _Halt, deadline: float) -> None:
    """Show and match every queued line in the order they arrived."""
    loop = asyncio.get_running_loop()
    while (lines := await queued.next()) is not None:
        # A shown line goes alone, so it is in the console before its match ends.
        alone = any(_shown(line, spec) for line in lines)
        for group in [[line] for line in lines] if alone else [lines]:
            for line in group:
                _show(line, spec)
            left = deadline - loop.time()
            # Past the deadline only a leftover program's line comes in, still matched for a grace.
            await _first_match(group, spec, halt, left if left > 0 else PIPE_CLOSE_GRACE)
        queued.unmatched -= 1


async def _drain(reading: asyncio.Future[None], queued: _Lines) -> None:
    """Let the readers take what is left for a grace, then stop them where they are."""
    while not reading.done():
        # Time the readers wait for a match is not the leftover program's.
        waited = queued.full()
        await asyncio.wait({reading}, timeout=PIPE_CLOSE_GRACE)
        if not (waited or queued.full()):
            reading.cancel()
            break
    await queued.end()
    if reading.done() and not reading.cancelled():
        reading.result()


def _outcome(
    states: dict[str, _StreamState],
    spec: LaunchSpec,
    halt: _Halt,
    ended_on_own: bool,
    exit_code: int,
    start_error: str | None,
) -> ProcessOutcome:
    """The captured tails with the run's status; a stream that dropped its front says so."""
    for stream, state in states.items():
        if state.dropped and spec.logger is not None:
            spec.logger.warn(f"{stream.capitalize()} truncated: {state.dropped} bytes dropped")
    return ProcessOutcome(
        stdout=states["stdout"].text(),
        stderr=states["stderr"].text(),
        exit_code=exit_code,
        ended_on_own=ended_on_own,
        stop=halt.stop,
        match_line=halt.match_line,
        match_stream=halt.match_stream,
        start_error=start_error,
    )


async def run_local_process(
    spec: LaunchSpec, on_stop: Callable[[ProcessOutcome], None] | None = None
) -> ProcessOutcome:
    lifeline_r, lifeline_w = os.pipe()
    status_r, status_w = os.pipe()
    stdout_r, stdout_w = os.pipe()
    stderr_r, stderr_w = os.pipe()
    output = _Output(stdout_r, stderr_r)
    states = {"stdout": _StreamState(), "stderr": _StreamState()}
    try:
        try:
            proc = await asyncio.create_subprocess_exec(
                sys.executable,
                "-I",
                str(WATCHDOG_PATH),
                str(lifeline_r),
                str(status_w),
                *spec.argv,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=stdout_w,
                stderr=stderr_w,
                cwd=spec.cwd,
                env=spec.env,
                start_new_session=True,
                pass_fds=(lifeline_r, status_w),
            )
        except OSError as exc:
            return ProcessOutcome("", "", -1, False, None, None, None, exc.strerror or str(exc))
        finally:
            for fd in (lifeline_r, status_w, stdout_w, stderr_w):
                os.close(fd)
        halt = _Halt(proc.pid, status_r, spec)
        queued = _Lines()
        reading = asyncio.ensure_future(_read_output(output, states, queued))
        loop = asyncio.get_running_loop()
        deadline = loop.time() + spec.timeout
        matching = asyncio.ensure_future(_match_lines(queued, spec, halt, deadline))

        def deadline_passed() -> None:
            # A program that ended in time is only waited for while its lines are matched.
            if proc.returncode is None or queued.unmatched:
                halt.time_out()

        timer = loop.call_at(deadline, deadline_passed)
        try:
            await proc.wait()
            await _drain(reading, queued)
            await matching
            halt.settle()
            if halt.failure is not None:
                raise halt.failure
            ended_on_own, exit_code, start_error = _read_status(status_r)
            if halt.terminated:
                ended_on_own, exit_code = False, STOPPED_EXIT_CODE
        except BaseException as exc:
            halt.abort()
            try:
                if on_stop is not None and isinstance(exc, asyncio.CancelledError):
                    # The cancel must reach the caller whatever the readers raise.
                    with suppress(Exception):
                        await _drain(reading, queued)
                        await matching
                    on_stop(_outcome(states, spec, halt, False, STOPPED_EXIT_CODE, None))
            finally:
                reading.cancel()
                matching.cancel()
            raise
        finally:
            timer.cancel()
    finally:
        os.close(lifeline_w)
        os.close(status_r)
        output.close()
    return _outcome(states, spec, halt, ended_on_own, exit_code, start_error)
