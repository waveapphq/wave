"""Stop on Pattern while a match is slow (REQ-3.4.1.1, REQ-3.4.1.2, SHRUN-13, SHRUN-14, PYRUN-11).

Lines of both streams are matched in the order they arrived and the first match wins. A script
that ended waits for the lines already read, up to the Block's Timeout, which ends a match under
way with its own reason. A line shows in the console before its match ends, and a secret stream
stays out of the console and of the message.
"""

import asyncio
import os
import re
import time
from collections.abc import Sequence
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock

import pytest

from tests.pattern_process_support import (
    ENDLESS_TEXT,
    SLOW_PATTERN,
    SLOW_TEXT,
    LoopWatch,
    PatternProcesses,
    pattern_processes,
)
from wavecore.plugins import _local_process
from wavecore.plugins._local_process import (
    LaunchSpec,
    Match,
    Matching,
    Patterns,
    match_here,
    run_local_process,
)
from wavecore.plugins.base import PluginBase
from wavecore.plugins.python import PythonPlugin
from wavecore.plugins.shell_exec import ShellExecPlugin
from wavecore.plugins.shell_script import ShellScriptPlugin

__all__ = ["pattern_processes"]

# Slow on a run of letters, and a match on its own word.
FAIL_ON_ERROR = f"{SLOW_PATTERN}|^ERROR"
PASS_ON_READY = "^READY"
FAIL_LINE = "Output matched the fail pattern"
PASS_LINE = "Output matched the pass pattern"

BLOCKS: dict[str, tuple[type[PluginBase], str]] = {
    "shell-script": (ShellScriptPlugin, "script"),
    "shell-exec": (ShellExecPlugin, "command"),
    "python": (PythonPlugin, "script"),
}
NOUNS = {"shell-script": "Script", "shell-exec": "Command", "python": "Script"}


async def run_block(
    kind: str, script: str, *, secret: list[str] | None = None, **settings: Any
) -> tuple[dict[str, Any], MagicMock]:
    """The Block's outputs, a failure recorded beside them, and the console it wrote to."""
    plugin, name = BLOCKS[kind]
    if kind == "python":
        script = f"import subprocess\nsubprocess.run(['/bin/sh', '-c', {script!r}])\n"
    logger = MagicMock()
    result = await plugin().execute(
        {
            "parameters": {
                name: script,
                "stop_on_pattern": True,
                "on_error": "record",
                **settings,
            },
            "variables": {},
            "logger": logger,
            "output_bindings": {},
            "output_types": {},
            "output_secret_fields": secret or [],
            "testdata_dirs": [],
        }
    )
    return result, logger


def console(logger: MagicMock) -> list[str]:
    """Every line the Block wrote to the console, at any level, in order."""
    return [str(call.args[0]) for call in logger.method_calls if call.args]


def with_leftover(script: str, pid_file: Path) -> str:
    """The script, ended once a program in a session of its own holds its output open."""
    return (
        f"{script}; setsid sh -c 'echo $$ > \"{pid_file}\"; exec sleep 9' &\n"
        f'while [ ! -s "{pid_file}" ]; do sleep 0.01; done\n'
    )


@pytest.mark.parametrize("kind", list(BLOCKS))
class TestAScriptThatEnded:
    """Its last lines are matched before the Block is judged."""

    async def test_a_match_behind_a_slow_line_still_counts(self, kind: str) -> None:
        script = f"echo '{SLOW_TEXT}'; echo 'ERROR at the end'"

        async with LoopWatch() as watch:
            result, _ = await run_block(kind, script, fail_pattern=FAIL_ON_ERROR)

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert result["reason"] == "FailPattern"
        assert result["error"] == f"{FAIL_LINE}: ERROR at the end"
        assert result["stdout"] == f"{SLOW_TEXT}\nERROR at the end\n"

    async def test_slow_lines_with_no_match_leave_the_exit_code_to_decide(self, kind: str) -> None:
        async with LoopWatch() as watch:
            result, _ = await run_block(
                kind, f"echo '{SLOW_TEXT}'; echo fine", fail_pattern=FAIL_ON_ERROR
            )

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert result["success"] is True
        assert result["exit_code"] == 0
        assert result["reason"] == ""


class TestALeftoverProgram:
    """A program that keeps the output open ends the reading after its grace, not the matching."""

    async def test_the_lines_already_read_are_still_matched(self, tmp_path: Path) -> None:
        script = with_leftover(f"echo '{SLOW_TEXT}'; echo 'ERROR late'", tmp_path / "leftover.pid")

        started = time.monotonic()
        async with LoopWatch() as watch:
            result, _ = await run_block("shell-script", script, fail_pattern=FAIL_ON_ERROR)

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert result["error"] == f"{FAIL_LINE}: ERROR late"
        assert time.monotonic() - started < 8

    async def test_the_short_grace_stays(self, tmp_path: Path) -> None:
        script = with_leftover("echo fine", tmp_path / "leftover.pid")

        started = time.monotonic()
        result, _ = await run_block("shell-script", script, fail_pattern="^ERROR")
        took = time.monotonic() - started

        assert result["success"] is True
        assert result["stdout"] == "fine\n"
        assert 1 <= took < 6


class TestTheOrderOfLines:
    """Both streams go through one queue; the first line that matches decides."""

    async def test_the_line_that_arrived_first_wins_over_the_other_stream(self) -> None:
        script = (
            f"echo '{SLOW_TEXT}'; sleep 0.3; echo 'ERROR first'; sleep 0.3; "
            "echo 'READY second' >&2; sleep 20"
        )

        async with LoopWatch() as watch:
            result, logger = await run_block(
                "shell-script", script, fail_pattern=FAIL_ON_ERROR, pass_pattern=PASS_ON_READY
            )

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert result["reason"] == "FailPattern"
        assert result["error"] == f"{FAIL_LINE}: ERROR first"
        assert not [line for line in console(logger) if line.startswith(PASS_LINE)]

    async def test_the_first_of_two_matching_lines_wins(self) -> None:
        script = f"echo '{SLOW_TEXT}'; echo 'READY 1'; echo 'ERROR 2'; echo 'READY 3'; sleep 20"

        async with LoopWatch() as watch:
            result, logger = await run_block(
                "shell-script", script, fail_pattern=FAIL_ON_ERROR, pass_pattern=PASS_ON_READY
            )

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert result["success"] is True
        assert [line for line in console(logger) if line.startswith(PASS_LINE)] == [
            f"{PASS_LINE}: READY 1"
        ]

    async def test_the_console_shows_the_lines_in_order(
        self, pattern_processes: PatternProcesses  # noqa: F811
    ) -> None:
        script = "for n in 1 2 3 4 5 6 7 8; do echo \"out $n\"; done; echo 'READY'; sleep 20"

        _, logger = await run_block(
            "shell-script", script, pass_pattern=PASS_ON_READY, stream_output=True
        )

        assert len(pattern_processes.groups) == 1
        shown = [line for line in console(logger) if line.startswith(("out", "READY"))]
        assert shown == [*(f"out {n}" for n in range(1, 9)), "READY"]


@pytest.mark.parametrize("kind", list(BLOCKS))
class TestATimeoutDuringAMatch:
    """The Block ends at its Timeout with its Timeout reason and message."""

    @pytest.mark.parametrize("after", ["", "; sleep 30"], ids=["ended", "still running"])
    async def test_the_block_ends_at_once(
        self,
        kind: str,
        after: str,
        pattern_processes: PatternProcesses,  # noqa: F811
    ) -> None:
        quick, _ = await run_block(kind, "echo fine", fail_pattern=FAIL_ON_ERROR)
        assert len(pattern_processes.groups) == 1
        assert quick["success"] is True

        started = time.monotonic()
        result, logger = await run_block(
            kind,
            f"echo '{ENDLESS_TEXT}'{after}",
            fail_pattern=FAIL_ON_ERROR,
            timeout=2,
            stream_output=True,
        )
        took = time.monotonic() - started

        assert 1.9 <= took < 5
        assert result["success"] is False
        assert result["reason"] == "Timeout"
        assert result["error"] == f"{NOUNS[kind]} timed out after 2 seconds"
        assert result["stdout"] == f"{ENDLESS_TEXT}\n"
        assert ENDLESS_TEXT in console(logger)
        assert pattern_processes.running() == []


class TestASecretStream:
    """A line of a secret stream is matched, and shown nowhere."""

    @pytest.mark.parametrize("stream", ["stdout", "stderr"])
    async def test_the_match_names_no_line(self, stream: str) -> None:
        redirect = " >&2" if stream == "stderr" else ""
        script = f"echo '{SLOW_TEXT}'{redirect}; echo 'ERROR hidden-value'{redirect}; sleep 20"

        async with LoopWatch() as watch:
            result, logger = await run_block(
                "shell-script",
                script,
                secret=[stream],
                fail_pattern=FAIL_ON_ERROR,
                stream_output=True,
            )

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert result["error"] == FAIL_LINE
        assert result["reason"] == "FailPattern"
        shown = "\n".join(console(logger))
        assert "hidden-value" not in shown
        assert SLOW_TEXT not in shown

    async def test_an_open_stream_beside_it_is_still_named(self) -> None:
        script = f"echo '{SLOW_TEXT}'; echo 'READY open' >&2; sleep 20"

        async with LoopWatch() as watch:
            _, logger = await run_block(
                "shell-script",
                script,
                secret=["stdout"],
                pass_pattern=f"{SLOW_PATTERN}|{PASS_ON_READY}",
            )

        assert watch.kept_running(), (watch.longest_wait, watch.elapsed)
        assert f"{PASS_LINE}: READY open" in console(logger)


def launch(script: str, matching: Matching, timeout: float = 30) -> LaunchSpec:
    """A script whose lines the given function matches."""
    return LaunchSpec(
        argv=["/bin/sh", "-c", script],
        cwd="/",
        env=dict(os.environ),
        timeout=timeout,
        stream_output=False,
        secret_streams=frozenset(),
        pass_re=None,
        fail_re=re.compile("^ERROR"),
        logger=None,
        matching=matching,
    )


class TestTheMatchingOfTheCaller:
    """The caller says how lines are matched, and how that ends decides how the run ends."""

    async def test_a_failure_of_it_ends_the_script_and_reaches_the_caller(self) -> None:
        async def broken(_patterns: Patterns, _lines: Sequence[str], _seconds: float) -> None:
            raise RuntimeError("the matcher is gone")

        spec = launch("echo one; sleep 20", broken)

        started = time.monotonic()
        with pytest.raises(RuntimeError, match="^the matcher is gone$"):
            await run_local_process(spec)

        assert time.monotonic() - started < 5

    async def test_a_time_out_of_it_is_the_timeout_of_the_run(self) -> None:
        async def out_of_time(_patterns: Patterns, _lines: Sequence[str], _seconds: float) -> None:
            raise TimeoutError

        started = time.monotonic()
        outcome = await run_local_process(launch("echo one; sleep 20", out_of_time))

        assert time.monotonic() - started < 5
        assert outcome.stop == "timeout"
        assert outcome.ended_on_own is False
        assert outcome.stdout == "one\n"

    async def test_lines_that_waited_to_be_read_are_matched_after_the_script_ended(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(_local_process, "QUEUED_READS", 1)
        matched: list[str] = []

        async def slow(_patterns: Patterns, lines: Sequence[str], _seconds: float) -> Match | None:
            await asyncio.sleep(0.8)
            matched.extend(lines)
            return None

        script = "for n in 1 2 3 4 5 6; do echo line $n; sleep 0.05; done"
        outcome = await run_local_process(launch(script, slow))

        assert matched == [f"line {n}" for n in range(1, 7)]
        assert outcome.stdout == "".join(f"line {n}\n" for n in range(1, 7))
        assert (outcome.ended_on_own, outcome.exit_code, outcome.stop) == (True, 0, None)

    async def test_a_leftover_program_does_not_time_out_a_script_that_ended_in_time(
        self, tmp_path: Path
    ) -> None:
        script = with_leftover("echo fine", tmp_path / "leftover.pid")

        started = time.monotonic()
        outcome = await run_local_process(launch(script, match_here, timeout=0.9))

        assert time.monotonic() - started > 0.9
        assert (outcome.ended_on_own, outcome.exit_code, outcome.stop) == (True, 0, None)
        assert outcome.stdout == "fine\n"
