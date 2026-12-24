"""The bridge between the event loop and the synchronous work it hands to a thread.

run_verb lets a plugin's prepare hook settle the params and mask the values it
names, then runs one synchronous core off the event loop and materializes its
envelope into block outputs (REQ-5.1.1, REQ-3.4.1.5, REQ-3.4.1.10). A canceled
call ends every process the core launched and runs every cancel it holds
(REQ-3.2.2.4). log_via builds the two-argument callable a core logs through.
evaluate_off_loop gives the checks, filters and settings of a run the same bridge,
so one that holds a slow pattern never holds up the event loop (REQ-3.3.1.2).
"""

import asyncio
from collections.abc import Callable, Mapping
from concurrent.futures import Executor, ThreadPoolExecutor
from contextlib import suppress
from contextvars import copy_context
from functools import partial
from typing import Any, Protocol, Self, runtime_checkable

from wavecore.connectivity import run_log
from wavecore.core.remote_exec.materialize import materialize
from wavecore.plugins import _process_group
from wavecore.plugins._pattern_process import MatchNeedsThread, without_matching

VerbRun = Callable[[dict[str, Any], Callable[[str, str], None]], dict[str, Any]]
Prepare = Callable[[dict[str, Any], dict[str, Any]], tuple[dict[str, Any], list[str]]]


# Apart from asyncio's own few threads, so a run with many long verbs still reads its settings.
_EVALUATIONS = ThreadPoolExecutor(max_workers=128, thread_name_prefix="wave-evaluation")


class LoopCalls:
    """The calls a thread hands back to the event loop, none once its caller has gone on."""

    def __init__(self) -> None:
        self._loop = asyncio.get_running_loop()
        self._open = True

    def call(self, function: Callable[..., None], *args: Any) -> None:
        """Run the function on the loop thread, in the order the calls were made."""
        with suppress(RuntimeError):
            self._loop.call_soon_threadsafe(self._run, function, *args)

    def close(self) -> None:
        self._open = False

    def _run(self, function: Callable[..., None], *args: Any) -> None:
        # Asked in its turn on the loop, since a stop may have come after the call.
        if self._open:
            function(*args)


@runtime_checkable
class SharedVariables(Protocol):
    """The variables of a run, which its Parallel lanes read and write at the same time."""

    @property
    def turn(self) -> asyncio.Lock:
        """Held by the one evaluation under way."""

    def seen_by(self, hand_back: Callable[..., None]) -> Self:
        """The variables as they stand now, for one evaluation in a thread."""


async def run_off_loop[T](
    work: Callable[..., T], *args: Any, calls: LoopCalls, threads: Executor | None = None
) -> T:
    """Run synchronous work in a thread; a cancel ends what it launched and silences it."""
    processes = _process_group.HeldGroups()
    token = _process_group.RUNNING.set(processes)
    try:
        if threads is None:
            return await asyncio.to_thread(work, *args)
        in_context = partial(copy_context().run, work, *args)
        return await asyncio.get_running_loop().run_in_executor(threads, in_context)
    except asyncio.CancelledError:
        # Silenced first: a canceled statement unwinds while the stop runs, unheard.
        calls.close()
        # The thread runs on, so what it launches or holds after this ends as it registers.
        processes.stop()
        raise
    finally:
        calls.close()
        _process_group.RUNNING.reset(token)


async def match_in_thread[T](work: Callable[[], T]) -> T:
    """Run work that matches patterns, and reads nothing a run still changes, in a thread."""
    return await run_off_loop(work, calls=LoopCalls(), threads=_EVALUATIONS)


async def match_off_loop[T](work: Callable[[], T]) -> T:
    """Run work here, or in a thread once it comes to a pattern."""
    try:
        return without_matching(work)
    except MatchNeedsThread:
        return await match_in_thread(work)


async def evaluate_off_loop[T](variables: Mapping[str, Any], work: Callable[[Any], T]) -> T:
    """Run work that reads the variables, one evaluation of a run at a time.

    Work that comes to a pattern starts over in a thread. It then reads the variables as they
    stand: a write from another lane meanwhile counts from the next evaluation on, and never
    disturbs this one.
    """
    if not isinstance(variables, SharedVariables):
        return await match_off_loop(partial(work, dict(variables)))
    async with variables.turn:
        try:
            return without_matching(partial(work, variables))
        except MatchNeedsThread:
            calls = LoopCalls()
            seen = variables.seen_by(calls.call)
            return await run_off_loop(work, seen, calls=calls, threads=_EVALUATIONS)


def log_via(logger: Any) -> Callable[[str, str], None]:
    """The verb log callable: each level writes through the matching context logger method."""

    def log(level: str, message: str) -> None:
        getattr(logger, level.lower())(message)

    return log


async def run_verb(
    verb_run: VerbRun,
    params: dict[str, Any],
    context: dict[str, Any],
    *,
    prepare: Prepare | None = None,
) -> dict[str, Any]:
    """Run one sync verb off the loop and materialize its envelope into block outputs."""
    if prepare is not None:
        params, values = prepare(params, context)
        register_secret = context.get("register_secret")
        # Masked before the thread starts, so no line the verb logs can carry a value.
        if callable(register_secret):
            for value in values:
                register_secret(value)
    calls = LoopCalls()
    logger = context.get("logger")
    write = None if logger is None else log_via(logger)

    def log(level: str, message: str) -> None:
        # The console stream only accepts lines written on the loop thread.
        if write is not None:
            calls.call(write, level, message)

    run_log_token = run_log.RUN_LOG.set(run_log.RunLog(log))
    try:
        envelope = await run_off_loop(verb_run, params, log, calls=calls)
    finally:
        run_log.RUN_LOG.reset(run_log_token)
    outputs: dict[str, Any] = materialize(envelope, context.get("register_secret"))
    return outputs
