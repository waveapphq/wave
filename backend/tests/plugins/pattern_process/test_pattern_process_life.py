"""No pattern process outlives its Block (REQ-3.2.2.4, REQ-3.3.1.2, REQ-3.4.1.1, REQ-3.5.4.3).

Each way a Block ends is taken during a slow match: a finish, a failure, a Timeout, a Stop, a
lane cut short by another lane or its time limit, a round cut short by Wait Until, and a WAVE
that is killed. In every case but the last, WAVE waits until the process is gone.
"""

import asyncio
import json
import os
import signal
import subprocess
import sys
import time
from collections.abc import Generator
from pathlib import Path

import pytest

from tests.api.services.workbench.parallel_harness import (
    branch,
    delay_node,
    edge,
    engine_registries,
    log_messages,
    parallel_node,
)
from tests.api.services.workbench.pattern_harness import (
    BLOCK,
    GRAPHS,
    StartedRun,
    pattern_blocks,
    ran,
    wait_until,
)
from tests.api.services.workbench.slot_harness import Graph
from tests.pattern_process_support import (
    ENDLESS_TEXT,
    SLOW_PATTERN,
    SLOW_TEXT,
    WORKER_FILE,
    PatternProcesses,
    command_line,
    group_members,
    live_processes,
    pattern_processes,
    regex_check,
    regex_filter,
    until,
    until_matching,
)
from wavecore.plugins._pattern_process import PatternProcessEnded, holding_patterns
from wavecore.plugins._process_group import kill_group

__all__ = ["engine_registries", "pattern_blocks", "pattern_processes"]

pytestmark = pytest.mark.usefixtures("pattern_blocks")

FAST_TEXT = "aaa"
EVERY_KIND = sorted(GRAPHS)
SCRIPT_KINDS = ["python", "shell-exec", "shell-script"]
TIMED_OUT = {
    "python": "Script timed out after 1 second",
    "shell-exec": "Command timed out after 1 second",
    "shell-script": "Script timed out after 1 second",
}


async def starts_one_process(processes: PatternProcesses, kind: str, folder: Path) -> None:
    """A quick match of the same Block runs in a process of its own, gone with the Block."""
    await ran(GRAPHS[kind](FAST_TEXT, SLOW_PATTERN, folder))
    assert len(processes.groups) == 1
    assert_gone(processes)


def assert_gone(processes: PatternProcesses) -> None:
    """Nothing of any group runs, and WAVE waited for each group's leader."""
    assert processes.running() == []
    assert processes.unreaped() == []


class TestABlockThatEndsByItself:
    """A finish and a failure both take the process along."""

    @pytest.mark.parametrize("kind", EVERY_KIND)
    async def test_nothing_is_left_after_a_quick_match(
        self,
        kind: str,
        pattern_processes: PatternProcesses,  # noqa: F811
        tmp_path: Path,
    ) -> None:
        await starts_one_process(pattern_processes, kind, tmp_path)

    @pytest.mark.parametrize("kind", ["assert", "csv", "file-io", "shell-script"])
    async def test_nothing_is_left_after_a_slow_match(
        self,
        kind: str,
        pattern_processes: PatternProcesses,  # noqa: F811
        tmp_path: Path,
    ) -> None:
        run = await ran(GRAPHS[kind](SLOW_TEXT, SLOW_PATTERN, tmp_path))

        assert len(pattern_processes.groups) == 1
        assert_gone(pattern_processes)
        assert run.states[BLOCK] in ("passed", "warning"), run.states

    async def test_nothing_is_left_after_a_failure(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        graph = GRAPHS["csv"](SLOW_TEXT, SLOW_PATTERN, tmp_path)
        values = graph.nodes[0]["data"]["config"]["values"]
        values["csv_content"] = f"text\n{SLOW_TEXT}\nb\n"
        second = regex_filter("(")
        second["conditions"][0]["variable"] = "_cell"
        values["filters"] = [regex_filter(f"{SLOW_PATTERN}|b"), second]

        run = await ran(graph)

        assert len(pattern_processes.groups) == 1
        assert_gone(pattern_processes)
        assert run.states[BLOCK] == "failed"

    async def test_a_block_with_no_pattern_starts_no_process(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        graph = GRAPHS["shell-script"](FAST_TEXT, SLOW_PATTERN, tmp_path)
        del graph.nodes[0]["data"]["config"]["values"]["stop_on_pattern"]

        run = await ran(graph)

        assert run.states[BLOCK] == "passed"
        assert pattern_processes.groups == []


class TestATimeout:
    """The Block's own Timeout ends a match under way."""

    @pytest.mark.parametrize("kind", SCRIPT_KINDS)
    async def test_a_script_block(
        self,
        kind: str,
        pattern_processes: PatternProcesses,  # noqa: F811
        tmp_path: Path,
    ) -> None:
        await starts_one_process(pattern_processes, kind, tmp_path)
        graph = GRAPHS[kind](ENDLESS_TEXT, SLOW_PATTERN, tmp_path)
        graph.nodes[0]["data"]["config"]["values"]["timeout"] = 1

        started = time.monotonic()
        run = await ran(graph)

        assert time.monotonic() - started < 5
        assert len(pattern_processes.groups) == 2
        assert_gone(pattern_processes)
        assert run.states[BLOCK] == "failed"
        messages = log_messages(run.session_id)
        assert any(TIMED_OUT[kind] in line for line in messages), messages

    async def test_a_wait_until_gives_up_during_a_check(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        await starts_one_process(pattern_processes, "wait-until", tmp_path)

        started = time.monotonic()
        run = await ran(wait_until(ENDLESS_TEXT, SLOW_PATTERN, 1000))

        assert time.monotonic() - started < 5
        assert len(pattern_processes.groups) == 2
        assert_gone(pattern_processes)
        assert run.states[BLOCK] == "warning"
        assert run.variables["answer"] is False
        assert 1000 <= run.variables["waited"] < 5000
        gave_up = f"[WAIT] Gave up after {run.variables['waited']} ms: condition not met"
        assert gave_up in log_messages(run.session_id)

    async def test_a_wait_until_that_fails_its_scope_gives_the_same_reason(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        await starts_one_process(pattern_processes, "wait-until", tmp_path)

        run = await ran(
            wait_until(
                ENDLESS_TEXT, SLOW_PATTERN, 1000, fail_current_scope=True, message="still busy"
            )
        )

        assert_gone(pattern_processes)
        assert run.states[BLOCK] == "failed"
        gave_up = f"[WAIT] Gave up after {run.variables['waited']} ms: still busy"
        assert gave_up in log_messages(run.session_id)


class TestAStop:
    """Stop ends the run and the process at once."""

    @pytest.mark.parametrize("kind", EVERY_KIND)
    async def test_during_a_slow_match(
        self,
        kind: str,
        pattern_processes: PatternProcesses,  # noqa: F811
        tmp_path: Path,
    ) -> None:
        await starts_one_process(pattern_processes, kind, tmp_path)
        run = StartedRun(GRAPHS[kind](ENDLESS_TEXT, SLOW_PATTERN, tmp_path))
        await until_matching(pattern_processes)

        took = await run.stopped()

        assert_gone(pattern_processes)
        assert took < 3
        assert run.status == "stopped"


class TestABlockCutShort:
    """A lane or a round that something else ends takes the process of its Block along."""

    @staticmethod
    def _beside_a_quick_lane(join: str, limit: int | None, tmp_path: Path) -> Graph:
        slow = GRAPHS["assert"](ENDLESS_TEXT, SLOW_PATTERN, tmp_path)
        lanes = [branch("slow", "Slow", time_limit=limit), branch("quick", "Quick")]
        return Graph(
            [parallel_node("split", lanes, join=join), *slow.nodes, delay_node("quick-1", 700)],
            [
                edge("start-node", "split"),
                edge("split", BLOCK, "slow"),
                edge("split", "quick-1", "quick"),
            ],
            slow.variables,
        )

    async def test_a_lane_another_lane_ends(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        await starts_one_process(pattern_processes, "assert", tmp_path)

        run = await ran(self._beside_a_quick_lane("first", None, tmp_path))

        assert len(pattern_processes.groups) == 2
        assert_gone(pattern_processes)
        assert run.states[BLOCK] == "stopped"
        assert run.status == "passed", log_messages(run.session_id)

    async def test_a_lane_that_exceeds_its_time_limit(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        await starts_one_process(pattern_processes, "assert", tmp_path)

        run = await ran(self._beside_a_quick_lane("all", 500, tmp_path))

        assert len(pattern_processes.groups) == 2
        assert_gone(pattern_processes)
        assert run.states[BLOCK] == "stopped"
        assert "Branch 'Slow' exceeded its time limit of 500 ms" in log_messages(run.session_id)

    async def test_a_section_that_exceeds_its_time_limit(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        await starts_one_process(pattern_processes, "assert", tmp_path)
        graph = self._beside_a_quick_lane("all", None, tmp_path)
        graph.nodes[0]["data"]["config"]["values"]["time_limit"] = 500

        run = await ran(graph)

        assert len(pattern_processes.groups) == 2
        assert_gone(pattern_processes)
        assert run.states[BLOCK] == "stopped"

    async def test_a_round_the_wait_cuts_short(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        await starts_one_process(pattern_processes, "csv", tmp_path)
        body = GRAPHS["csv"](ENDLESS_TEXT, SLOW_PATTERN, tmp_path)
        wait = wait_until("", "never", 700, mode="retry").nodes[0]
        wait["id"] = "wait"
        wait["data"]["config"]["values"]["conditions"] = [
            {"type": "expression", "expression": "False"}
        ]
        wait["data"]["config"]["outputBindings"] = {}
        graph = Graph(
            [wait, *body.nodes],
            [edge("start-node", "wait"), edge("wait", BLOCK, "retry")],
            body.variables,
        )

        run = await ran(graph)

        assert len(pattern_processes.groups) == 2
        assert_gone(pattern_processes)
        assert run.states[BLOCK] == "stopped"
        assert run.states["wait"] == "warning"


_STAND_IN = """
import asyncio
import json
import sys

from wavecore.controls.conditional import AssertControl

params = json.loads(sys.argv[1])
text = sys.argv[2]
asyncio.run(AssertControl().execute({"parameters": params, "variables": {"text": text}}))
"""


@pytest.fixture
def leftovers() -> Generator[list[int], None, None]:
    """The groups the test started or found, ended whatever the test did."""
    groups: list[int] = []
    yield groups
    for group in groups:
        kill_group(group)


class TestAKilledWave:
    """A WAVE that is killed during a match leaves no pattern process behind."""

    async def test_the_process_ends_with_a_stand_in_for_wave(
        self,
        leftovers: list[int],
        pattern_processes: PatternProcesses,  # noqa: F811
        tmp_path: Path,
    ) -> None:
        await starts_one_process(pattern_processes, "assert", tmp_path)
        params = {
            "assertions": [regex_check("text")],
            "mode": "split",
            "fail_current_scope": False,
        }
        wave = subprocess.Popen(
            [sys.executable, "-c", _STAND_IN, json.dumps(params), ENDLESS_TEXT],
            start_new_session=True,
        )
        leftovers.append(wave.pid)

        def groups_of_the_stand_in() -> list[int]:
            return [
                process.group
                for process in live_processes()
                if process.parent == wave.pid and WORKER_FILE in command_line(process.pid)
            ]

        await until("the stand-in starts its pattern process", groups_of_the_stand_in, 30)
        [group] = groups_of_the_stand_in()
        leftovers.append(group)
        assert group != wave.pid
        await until("its match is under way", lambda: _uses_cpu(group))

        os.kill(wave.pid, signal.SIGKILL)
        await asyncio.to_thread(wave.wait)

        await until("the pattern process is gone", lambda: not group_members(group), 5)


def _uses_cpu(group: int) -> bool:
    return any(process.cpu_ticks >= 15 for process in group_members(group))


class TestWhatTheProcessIsGiven:
    """It holds only the pattern and the text it is sent, and gets neither on its command line."""

    async def test_the_command_line_names_neither(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        await ran(GRAPHS["assert"]("marker-text", "marker-(text|other)", tmp_path))

        assert len(pattern_processes.commands) == 1
        [command] = pattern_processes.commands
        assert "marker" not in " ".join(command)
        assert any(part.endswith("_local_process_watchdog.py") for part in command)
        assert "-I" in command


class TestAProcessThatDiedByItself:
    """One the system ended between two matches, as it does when memory runs out."""

    async def test_the_next_match_says_so_and_the_block_ends_cleanly(
        self, pattern_processes: PatternProcesses  # noqa: F811
    ) -> None:
        with holding_patterns() as process:
            assert process.first_match(["a"], ["a"]) == (0, 0)
            [group] = pattern_processes.groups
            [matcher] = [
                member.pid
                for member in group_members(group)
                if member.pid != group and WORKER_FILE in command_line(member.pid)
            ]
            os.kill(matcher, signal.SIGKILL)
            await until("the process is gone", lambda: not group_members(group))

            with pytest.raises(
                Exception, match="^The pattern process ended before the match did$"
            ) as ended:
                process.first_match(["a"], ["a"])
            assert ended.type is PatternProcessEnded

        assert pattern_processes.groups == [group]
        assert_gone(pattern_processes)
