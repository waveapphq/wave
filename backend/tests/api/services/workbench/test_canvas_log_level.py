"""The Log Level of the open canvas decides what its runs write (REQ-3.2.1.2, REQ-3.7.2.6)."""

import uuid
from collections.abc import Callable, Iterator
from typing import Any

import pytest

from tests.api.open_canvas_support import Canvas, data_of, quiet, say
from tests.api.save_body_support import started_app
from wavecore.api.services import log_streaming_service
from wavecore.api.services.workbench import _common as wb_common

OUTSIDE_THE_WORKBENCH = "This run was started outside the Workbench, so it cannot be paused"


@pytest.fixture
def canvas(load_config: Callable[..., Any]) -> Iterator[Canvas]:
    load_config({"logging": {"run_level": "INFO"}})
    log_streaming_service._session_logs.clear()
    with started_app() as client:
        yield Canvas(client)
    log_streaming_service._session_logs.clear()


def _levels(canvas: Canvas) -> set[str]:
    return {line["level"] for line in canvas.read()["lines"]}


def _blocks_with_debug_lines(canvas: Canvas) -> set[str]:
    lines = canvas.read()["lines"]
    return {line["blockId"] for line in lines if line["level"] == "DEBUG" and line["blockId"]}


class TestTheLevelOfARun:
    def test_a_run_with_no_level_of_its_own_writes_at_the_run_log_level(
        self, canvas: Canvas
    ) -> None:
        canvas.run(canvas.test(say("one", "hello"), quiet()))

        assert _levels(canvas) == {"INFO"}

    def test_a_lower_level_writes_debug_lines_too(self, canvas: Canvas) -> None:
        canvas.run(canvas.test(say("one", "hello"), quiet()), log_level="DEBUG")

        assert _levels(canvas) == {"DEBUG", "INFO"}
        assert _blocks_with_debug_lines(canvas) == {"one", "quiet"}

    def test_a_higher_level_leaves_the_lines_below_it_out(self, canvas: Canvas) -> None:
        canvas.run(canvas.test(say("one", "hello"), say("two", "bad", "ERROR")), log_level="ERROR")

        assert canvas.messages() == ["bad"]

    def test_a_function_opened_on_its_own_takes_a_level(self, canvas: Canvas) -> None:
        canvas.run_function(canvas.function(say("one", "hello")), log_level="DEBUG")

        assert _levels(canvas) == {"DEBUG", "INFO"}

    def test_the_level_ends_with_the_canvas(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "hello"))
        canvas.run(test_id, log_level="DEBUG")
        canvas.clear()

        canvas.run(test_id)

        assert _levels(canvas) == {"INFO"}


class TestTheLevelDuringARun:
    """PATCH /workbench/{session_id}/log-level counts from the next line on."""

    def _patch(self, canvas: Canvas, session_id: str, level: str) -> Any:
        return canvas.client.patch(f"/workbench/{session_id}/log-level", json={"level": level})

    def _paused_before_two(self, canvas: Canvas, **extra: Any) -> str:
        test_id = canvas.test(say("one", "first"), say("two", "second"), say("three", "third"))
        session_id = canvas.start(test_id, breakpoints=["two", "three"], **extra)
        canvas.reaches(session_id, ["paused"])
        return session_id

    def _continue(self, canvas: Canvas, session_id: str) -> None:
        data_of(canvas.client.post(f"/workbench/{session_id}/continue"))

    def test_debug_lines_start_at_the_next_block(self, canvas: Canvas) -> None:
        session_id = self._paused_before_two(canvas)

        answer = data_of(self._patch(canvas, session_id, "DEBUG"))

        assert answer == {"session_id": session_id, "level": "DEBUG"}
        data_of(
            canvas.client.patch(f"/workbench/{session_id}/breakpoints", json={"breakpoints": []})
        )
        self._continue(canvas, session_id)
        canvas.ended(session_id)
        assert _blocks_with_debug_lines(canvas) == {"two", "three"}

    def test_back_at_info_debug_lines_are_no_longer_written(self, canvas: Canvas) -> None:
        session_id = self._paused_before_two(canvas, log_level="DEBUG")
        before = len(log_streaming_service.get_logs(session_id))

        answer = data_of(self._patch(canvas, session_id, "INFO"))

        assert answer == {"session_id": session_id, "level": "INFO"}
        data_of(
            canvas.client.patch(f"/workbench/{session_id}/breakpoints", json={"breakpoints": []})
        )
        self._continue(canvas, session_id)
        canvas.ended(session_id)
        lines = canvas.read()["lines"]
        assert "DEBUG" in {line["level"] for line in lines[:before]}
        assert "DEBUG" not in {line["level"] for line in lines[before:]}

    def test_an_unknown_session_answers_404(self, canvas: Canvas) -> None:
        missing = str(uuid.uuid4())

        response = self._patch(canvas, missing, "DEBUG")

        assert response.status_code == 404
        message = response.json().get("error", {}).get("message")
        assert message == f"Workbench session '{missing}' not found"

    def test_a_run_that_ended_answers_409(self, canvas: Canvas) -> None:
        session_id = canvas.run(canvas.test(say("one", "hello")))

        response = self._patch(canvas, session_id, "DEBUG")

        assert response.status_code == 409, response.text
        assert response.json()["error"]["message"] == (
            "Cannot update debug options: session is 'passed', not running"
        )

    @pytest.mark.parametrize("lineage", ["execution_id", "parent_execution_id"])
    def test_a_run_started_outside_the_workbench_answers_409(
        self, canvas: Canvas, lineage: str
    ) -> None:
        session_id = str(uuid.uuid4())
        wb_common._workbench_sessions[session_id] = {
            "session_id": session_id,
            "status": "running",
            lineage: str(uuid.uuid4()),
        }

        response = self._patch(canvas, session_id, "DEBUG")

        assert response.status_code == 409, response.text
        assert response.json()["error"]["message"] == OUTSIDE_THE_WORKBENCH
