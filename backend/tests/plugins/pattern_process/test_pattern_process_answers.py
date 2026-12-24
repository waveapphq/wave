"""What a match in the pattern process answers (REQ-3.3.1.2, REQ-3.4.1.10, REQ-3.1.3.25).

The answers and the messages of a pattern that does not compile are the ones Python's own engine
gives, whatever the text holds. One Block uses one process for all its matches, a container that
checks between other Blocks keeps one until it ends, and two Blocks at once have one each.
"""

import io
import json
import re
import runpy
import sys
from pathlib import Path

import pytest

from tests.api.services.workbench.parallel_harness import (
    branch,
    edge,
    engine_registries,
    log_messages,
    log_node,
    parallel_node,
    setter_node,
)
from tests.api.services.workbench.pattern_harness import (
    BLOCK,
    GRAPHS,
    SLOW_HIT_PATTERN,
    pattern_blocks,
    ran,
    wait_until,
)
from tests.api.services.workbench.slot_harness import Graph, case, switch_node
from tests.pattern_process_support import (
    SLOW_TEXT,
    PatternProcesses,
    matching_rows,
    pattern_processes,
    regex_check,
    regex_filter,
    rows,
)
from wavecore.plugins import _pattern_process_worker as worker

__all__ = ["engine_registries", "pattern_blocks", "pattern_processes"]

pytestmark = pytest.mark.usefixtures("pattern_blocks")

MEGABYTE = 1024 * 1024
ANSWERS = [
    pytest.param("release-42", r"^release-\d+$", True, id="match"),
    pytest.param("release-x", r"^release-\d+$", False, id="no match"),
    pytest.param("", "^$", True, id="empty text"),
    pytest.param("anything", "", True, id="empty pattern"),
    pytest.param("first\nsecond\r\nthird", r"first\nsecond\r\nthird", True, id="line breaks"),
    pytest.param("first\nsecond", "^second", False, id="caret is the text's start"),
    pytest.param("first\nsecond", "(?m)^second$", True, id="multiline flag"),
    pytest.param("first\nsecond", "first.second", False, id="dot stops at a line break"),
    pytest.param("Stra\u00dfe in M\u00fcnchen", r"^Stra\u00dfe in \w+$", True, id="German"),
    pytest.param("\u65e5\u672c\u8a9e\u306e\u6587", r"^\w{5}$", True, id="Japanese"),
    pytest.param("done \U0001f680", "\U0001f680$", True, id="outside the base plane"),
    pytest.param("a\x00b\u2028c", "a\x00b\u2028c", True, id="control characters"),
    pytest.param("x" * MEGABYTE + "end", "end$", True, id="one megabyte"),
    pytest.param("x" * MEGABYTE, "end$", False, id="one megabyte, no match"),
]
NO_CLOSING = "missing ), unterminated subpattern at position 0"


class TestTheAnswer:
    """The answer is the one of Python's engine."""

    @pytest.mark.parametrize(("text", "pattern", "found"), ANSWERS)
    async def test_a_check(
        self,
        text: str,
        pattern: str,
        found: bool,
        pattern_processes: PatternProcesses,  # noqa: F811
        tmp_path: Path,
    ) -> None:
        assert (re.search(pattern, text) is not None) is found

        run = await ran(GRAPHS["assert"](text, pattern, tmp_path))

        assert len(pattern_processes.groups) == 1
        assert run.variables["answer"] is found

    async def test_the_file_io_list_keeps_the_names_that_match(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        graph = GRAPHS["file-io"]("report-1.json", r"^report-.*\.json$", tmp_path)
        values = graph.nodes[0]["data"]["config"]["values"]
        for name in ("report-\u00fc.json", "report-2.yaml", "notes.txt"):
            (Path(values["path"]) / name).write_text("", encoding="utf-8")
        graph.nodes[0]["data"]["config"]["outputBindings"] = {"entries": "answer"}

        run = await ran(graph)

        assert len(pattern_processes.groups) == 1
        assert run.variables["answer"].col("name") == ["report-1.json", "report-\u00fc.json"]


class TestAPatternThatDoesNotCompile:
    """The message is the one of today at every place, and the process does not stay."""

    @staticmethod
    async def _error(graph: Graph) -> str:
        run = await ran(graph)
        assert run.states[BLOCK] in ("failed", "error"), run.states
        return "\n".join(log_messages(run.session_id))

    @pytest.mark.parametrize(
        ("kind", "message"),
        [
            pytest.param("assert", NO_CLOSING, id="assert"),
            pytest.param("if-else", NO_CLOSING, id="if-else"),
            pytest.param("csv", NO_CLOSING, id="csv"),
            pytest.param("plugin-setting", NO_CLOSING, id="expression"),
            pytest.param("file-io", f"Invalid pattern: {NO_CLOSING}", id="file-io"),
            pytest.param("shell-script", f"Invalid pass pattern: {NO_CLOSING}", id="shell-script"),
            pytest.param("shell-exec", f"Invalid pass pattern: {NO_CLOSING}", id="shell-exec"),
            pytest.param("python", f"Invalid pass pattern: {NO_CLOSING}", id="python"),
        ],
    )
    async def test_the_message(
        self,
        kind: str,
        message: str,
        pattern_processes: PatternProcesses,  # noqa: F811
        tmp_path: Path,
    ) -> None:
        text = await self._error(GRAPHS[kind]("aaa", "(", tmp_path))

        assert message in text
        assert pattern_processes.running() == []

    async def test_the_fail_pattern_is_named(self, tmp_path: Path) -> None:
        graph = GRAPHS["python"]("aaa", "a", tmp_path)
        graph.nodes[0]["data"]["config"]["values"]["fail_pattern"] = "("

        assert f"Invalid fail pattern: {NO_CLOSING}" in await self._error(graph)

    async def test_a_later_match_of_the_block_still_answers(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        good = await ran(GRAPHS["assert"]("aaa", "a", tmp_path))
        bad = await ran(GRAPHS["assert"]("aaa", "(", tmp_path))
        again = await ran(GRAPHS["assert"]("aaa", "b", tmp_path))

        assert len(pattern_processes.groups) >= 2
        assert good.variables["answer"] is True
        assert bad.states[BLOCK] in ("failed", "error")
        assert again.variables["answer"] is False


class TestOneProcessPerBlock:
    """A Block starts its process at its first pattern and uses it for every later one."""

    async def test_many_matches_of_a_filter(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        graph = GRAPHS["csv"]("line-0", r"^line-\d*7$", tmp_path)
        values = graph.nodes[0]["data"]["config"]["values"]
        values["csv_content"] = "text\n" + "".join(f"line-{n}\n" for n in range(500))
        values["filters"].append(regex_filter("7"))

        run = await ran(graph)

        assert len(pattern_processes.groups) == 1
        assert run.variables["answer"] == 50

    async def test_its_settings_and_its_check_share_one(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        graph = GRAPHS["file-io"]("aaa", "a", tmp_path)
        values = graph.nodes[0]["data"]["config"]["values"]
        values["pattern"] = f"'a' if {matching_rows(pattern='a')} else 'b'"
        graph.nodes[0]["data"]["expressionFields"] = ["pattern"]
        graph.variables["rows"] = rows("aaa")

        run = await ran(graph)

        assert len(pattern_processes.groups) == 1
        assert run.variables["answer"] == 1

    async def test_every_branch_of_an_if_else(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        graph = GRAPHS["if-else"]("aaa", "b", tmp_path)
        branches = graph.nodes[0]["data"]["config"]["values"]["branches"]
        branches.insert(
            1, {"type": "else_if", "id": "branch_2", "conditions": [regex_check("text", "^a+$")]}
        )
        graph.nodes.append(log_node("second", "Second"))
        graph.edges.append(edge(BLOCK, "second", "branch_2"))

        run = await ran(graph)

        assert len(pattern_processes.groups) == 1
        assert run.states["second"] == "passed"

    async def test_two_blocks_one_after_the_other_have_one_each(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        first = GRAPHS["assert"]("aaa", "a", tmp_path)
        second = GRAPHS["csv"]("aaa", "a", tmp_path).nodes[0]
        second["id"] = "second"
        second["data"]["config"]["outputBindings"] = {}
        graph = Graph([*first.nodes, second], [*first.edges, edge(BLOCK, "second")])
        graph.variables = first.variables

        await ran(graph)

        assert len(set(pattern_processes.groups)) == 2
        assert pattern_processes.running() == []

    async def test_two_blocks_at_once_have_one_each(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        first = GRAPHS["csv"](SLOW_TEXT, SLOW_HIT_PATTERN, tmp_path).nodes[0]
        second = GRAPHS["csv"](SLOW_TEXT, "^b", tmp_path).nodes[0]
        first["id"], second["id"] = "first", "second"
        first["data"]["config"]["outputBindings"] = {"row_count": "one"}
        second["data"]["config"]["outputBindings"] = {"row_count": "two"}
        graph = Graph(
            [parallel_node("split", [branch("b0"), branch("b1")]), first, second],
            [
                edge("start-node", "split"),
                edge("split", "first", "b0"),
                edge("split", "second", "b1"),
            ],
            {"one": None, "two": None},
        )

        run = await ran(graph)

        assert len(set(pattern_processes.groups)) == 2
        assert (run.variables["one"], run.variables["two"]) == (1, 0)


class TestOneProcessPerContainer:
    """A container that checks between other Blocks holds one from its first pattern to its end."""

    async def test_the_rounds_of_a_while(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        graph = GRAPHS["while"]("aaa", "^a{3,5}$", tmp_path)
        graph.nodes[0]["data"]["config"]["values"]["max_iterations"] = 20
        graph.nodes.append(setter_node("grow", "Grow", {"text": "text + 'a'"}, expressions=True))
        graph.edges.append(edge(BLOCK, "grow", "body"))

        run = await ran(graph)

        assert len(pattern_processes.groups) == 1
        assert pattern_processes.running() == []
        assert run.variables["text"] == "aaaaaa"

    async def test_the_cases_of_a_switch(
        self, pattern_processes: PatternProcesses  # noqa: F811
    ) -> None:
        node = switch_node(
            BLOCK,
            [
                case("c0", [regex_check("text", "^a")], break_on=False),
                case("c1", [regex_check("text", "^b")]),
                case("c2", [regex_check("text", "a$")]),
            ],
        )
        graph = Graph(
            [node, log_node("one", "One"), log_node("two", "Two"), log_node("three", "Three")],
            [
                edge("start-node", BLOCK),
                edge(BLOCK, "one", "c0"),
                edge(BLOCK, "two", "c1"),
                edge(BLOCK, "three", "c2"),
            ],
            {"text": "aaa"},
        )

        run = await ran(graph)

        assert len(pattern_processes.groups) == 1
        assert pattern_processes.running() == []
        assert (run.states["one"], run.states["three"]) == ("passed", "passed")

    async def test_the_checks_of_a_wait_until(
        self, pattern_processes: PatternProcesses  # noqa: F811
    ) -> None:
        run = await ran(wait_until("aaa", "^b", 300))

        assert len(pattern_processes.groups) == 1
        assert pattern_processes.running() == []
        assert run.variables["answer"] is False

    async def test_a_block_inside_the_container_has_its_own(
        self, pattern_processes: PatternProcesses, tmp_path: Path  # noqa: F811
    ) -> None:
        graph = GRAPHS["while"]("aaa", "^a{3}$", tmp_path)
        inner = GRAPHS["csv"]("aaa", "a", tmp_path).nodes[0]
        inner["id"] = "inner"
        inner["data"]["config"]["outputBindings"] = {}
        grow = setter_node("grow", "Grow", {"text": "text + 'a'"}, expressions=True)
        graph.nodes += [inner, grow]
        graph.edges += [edge(BLOCK, "inner", "body"), edge("inner", "grow")]

        await ran(graph)

        assert len(set(pattern_processes.groups)) == 2
        assert pattern_processes.running() == []


def request_lines(*requests: list[list[str]]) -> bytes:
    """What WAVE writes to the program: one line per request."""
    return b"".join(json.dumps(request).encode() + b"\n" for request in requests)


class TestTheProgram:
    """The program the process runs answers each request on a line of its own."""

    @pytest.mark.parametrize(
        ("patterns", "texts", "found"),
        [
            pytest.param(["a"], ["a"], [0, 0], id="match"),
            pytest.param(["x"], ["a", "b"], None, id="no match"),
            pytest.param(["x", "b"], ["a", "b"], [1, 1], id="second pattern on the second text"),
            pytest.param(["b", "a"], ["a", "b"], [0, 1], id="first text wins over first pattern"),
        ],
    )
    def test_the_first_text_any_pattern_matches(
        self, patterns: list[str], texts: list[str], found: list[int] | None
    ) -> None:
        assert worker.first_match(patterns, texts) == found

    def test_two_requests_in_a_row(self) -> None:
        answers = io.BytesIO()

        worker.serve(io.BytesIO(request_lines([["x", "b"], ["a", "b"]], [["x"], ["a"]])), answers)

        assert answers.getvalue() == b"[1, 1]\nnull\n"

    def test_its_start_as_a_program(self, monkeypatch: pytest.MonkeyPatch) -> None:
        requests = io.TextIOWrapper(io.BytesIO(request_lines([["a"], ["a"]])), encoding="utf-8")
        answers = io.BytesIO()
        monkeypatch.setattr(sys, "stdin", requests)
        monkeypatch.setattr(sys, "stdout", io.TextIOWrapper(answers, encoding="utf-8"))

        runpy.run_path(str(worker.__file__), run_name="__main__")

        assert answers.getvalue() == b"[0, 0]\n"
