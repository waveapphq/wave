"""Reports read each Block's times and error from the run, not from its lines (REQ-3.7.2.1)."""

from collections.abc import Callable, Iterator
from typing import Any

import pytest

from tests.api.open_canvas_support import ENDED, Canvas, data_of, fails, quiet, say, waits
from tests.api.save_body_support import Json, local_function_block, start_edge, started_app
from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.reports import builder

DIVISION = "division by zero"


@pytest.fixture
def at_level(load_config: Callable[..., Any]) -> Iterator[Callable[[str], Canvas]]:
    """A started app whose runs write from the given level on."""
    with started_app() as client:

        def _canvas(level: str) -> Canvas:
            load_config({"logging": {"run_level": level}})
            return Canvas(client)

        yield _canvas


def _tracked(canvas: Canvas, entity_type: str, entity_id: str) -> str:
    """Run the entity outside the Workbench to its end; the execution's id."""
    body = {"type": entity_type, "id": entity_id, "environment_id": canvas.environment_id}
    created = canvas.client.post("/executions", json=body)
    assert created.status_code == 201, created.text
    execution_id = str(created.json()["data"]["id"])
    canvas.reaches_execution(execution_id, ENDED)
    return execution_id


def _suite(canvas: Canvas, *test_ids: str) -> str:
    created = canvas.client.post("/suites", json={"name": "Two Tests", "tests": list(test_ids)})
    assert created.status_code == 201, created.text
    return str(created.json()["data"]["id"])


def _written(execution_id: str) -> set[str]:
    return {line["level"] for line in exec_storage._load_merged_logs(execution_id)}


def _rows(report: Json) -> dict[str, Json]:
    return {row["block_id"]: row for row in report["timeline"]["blocks"]}


class TestTimelineOfATrackedTest:
    @pytest.mark.parametrize("level", ["INFO", "FATAL"])
    def test_every_block_that_ran_has_its_times_without_debug_lines(
        self, at_level: Callable[[str], Canvas], level: str
    ) -> None:
        canvas = at_level(level)
        execution_id = _tracked(canvas, "test", canvas.test(quiet(), waits(), say("end", "done")))
        rows = _rows(builder.build_execution_report(execution_id))
        assert {name: row["status"] for name, row in rows.items()} == {
            "quiet": "passed",
            "wait": "passed",
            "end": "passed",
        }

        assert "DEBUG" not in _written(execution_id)
        assert [name for name, row in rows.items() if not row["started_at"]] == []
        assert [name for name, row in rows.items() if not row["ended_at"]] == []
        assert rows["wait"]["duration"] >= 0.2
        assert rows["quiet"]["duration"] < 0.2
        assert rows["quiet"]["ended_at"] <= rows["wait"]["started_at"]
        assert rows["wait"]["ended_at"] <= rows["end"]["started_at"]

    def test_a_block_of_a_function_body_has_its_times_too(
        self, at_level: Callable[[str], Canvas]
    ) -> None:
        canvas = at_level("INFO")
        body = local_function_block(
            "fn", "Body", nodes=[waits("inner")], edges=[start_edge("inner")]
        )
        execution_id = _tracked(canvas, "test", canvas.test(body))
        assert "DEBUG" not in _written(execution_id)

        inner = _rows(builder.build_execution_report(execution_id))["inner"]

        assert inner["duration"] is not None
        assert inner["duration"] >= 0.2

    def test_a_block_run_twice_spans_its_first_start_to_its_last_end(
        self, at_level: Callable[[str], Canvas]
    ) -> None:
        canvas = at_level("INFO")
        execution_id = _tracked(canvas, "test", canvas.loop_test(waits("inner"), times=2))
        assert "DEBUG" not in _written(execution_id)

        inner = _rows(builder.build_execution_report(execution_id))["inner"]

        assert inner["duration"] is not None
        assert inner["duration"] >= 0.4

    def test_a_block_the_run_never_reached_has_no_times(
        self, at_level: Callable[[str], Canvas]
    ) -> None:
        canvas = at_level("INFO")
        execution_id = _tracked(canvas, "test", canvas.test(quiet(), fails(), say("end", "done")))
        assert "DEBUG" not in _written(execution_id)

        rows = _rows(builder.build_execution_report(execution_id))

        assert rows["quiet"]["started_at"] is not None
        assert (rows["end"]["started_at"], rows["end"]["ended_at"]) == (None, None)


class TestErrorOfAFailedBlock:
    """The error text a report shows is the same at every level."""

    def test_the_failure_report_names_the_error_at_fatal(
        self, at_level: Callable[[str], Canvas]
    ) -> None:
        shown = {}
        for level in ("INFO", "FATAL"):
            canvas = at_level(level)
            execution_id = _tracked(canvas, "test", canvas.test(quiet(), fails()))
            [failed] = builder.build_failure_report(execution_id)["failed_tests"]
            [block] = failed["failed_blocks"]
            assert block["block_id"] == "boom"
            shown[level] = block["error"]
        assert DIVISION in shown["INFO"]
        assert _written(execution_id) <= {"FATAL"}

        assert shown["FATAL"] == shown["INFO"]

    def test_the_failure_report_of_a_suite_names_each_error_at_fatal(
        self, at_level: Callable[[str], Canvas]
    ) -> None:
        canvas = at_level("FATAL")
        suite_id = _suite(canvas, canvas.test(fails("first")), canvas.test(fails("second")))
        execution_id = _tracked(canvas, "suite", suite_id)
        assert _written(execution_id) <= {"FATAL"}

        failed = builder.build_failure_report(execution_id)["failed_tests"]

        blocks = [block for test in failed for block in test["failed_blocks"]]
        assert [block["block_id"] for block in blocks] == ["first", "second"]
        assert [DIVISION in (block["error"] or "") for block in blocks] == [True, True]

    def test_the_report_lists_the_error_at_fatal(self, at_level: Callable[[str], Canvas]) -> None:
        canvas = at_level("FATAL")
        execution_id = _tracked(canvas, "test", canvas.test(fails()))
        assert _written(execution_id) <= {"FATAL"}

        errors = builder.build_execution_report(execution_id)["errors"]

        assert [entry["block_path"] for entry in errors if DIVISION in entry["message"]] == ["boom"]

    def test_the_report_lists_an_error_once_when_its_line_was_written(
        self, at_level: Callable[[str], Canvas]
    ) -> None:
        canvas = at_level("INFO")
        execution_id = _tracked(canvas, "test", canvas.test(fails()))

        errors = builder.build_execution_report(execution_id)["errors"]

        assert [entry["block_path"] for entry in errors if DIVISION in entry["message"]] == ["boom"]


class TestReportOfAWorkbenchRun:
    def _report(self, canvas: Canvas) -> Json:
        generated = data_of(canvas.client.post("/workbench/session/report?format=json"))
        content = canvas.client.get(f"/workbench/session/artifacts/content/{generated['path']}")
        assert content.status_code == 200, content.text
        report: Json = content.json()
        return report

    def test_every_block_has_its_times_without_debug_lines(
        self, at_level: Callable[[str], Canvas]
    ) -> None:
        canvas = at_level("INFO")
        canvas.run(canvas.test(quiet(), waits()))

        report = self._report(canvas)

        assert "DEBUG" not in {line["level"] for line in report["logs"]}
        rows = _rows(report)
        assert [name for name, row in rows.items() if not row["started_at"]] == []
        assert rows["wait"]["duration"] >= 0.2

    def test_the_error_of_a_failed_block_is_listed_at_fatal(
        self, at_level: Callable[[str], Canvas]
    ) -> None:
        canvas = at_level("FATAL")
        canvas.run(canvas.test(fails()))

        report = self._report(canvas)

        assert {line["level"] for line in report["logs"]} <= {"FATAL"}
        errors = report["errors"]
        assert [entry["block_path"] for entry in errors if DIVISION in entry["message"]] == ["boom"]
