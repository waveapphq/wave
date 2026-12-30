"""The server remembers how each session ended, so a 404 means a restart (REQ-3.2.1.1)."""

import time
import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.open_canvas_support import CLEAR_EVERYTHING, WAIT_SECONDS, Canvas, quiet, say
from tests.api.save_body_support import started_app
from wavecore.api.services.workbench import _common as wb_common

REMEMBERED = 1000


@pytest.fixture
def canvas() -> Iterator[Canvas]:
    with started_app() as client:
        yield Canvas(client)


def _status(client: TestClient, session_id: str) -> tuple[int, Any]:
    """The status read: its code, and its data or its error's text."""
    response = client.get(f"/workbench/{session_id}/status")
    body = response.json()
    return response.status_code, body["data"] if body["success"] else body["error"]["message"]


def _paused(canvas: Canvas) -> str:
    session_id = canvas.start(canvas.test(say("one", "first"), quiet()), breakpoints=["quiet"])
    canvas.reaches(session_id, ["paused"])
    return session_id


def _passed(canvas: Canvas) -> str:
    """A session whose run passed, its task done."""
    session_id = canvas.run(canvas.test(say("one", "first")))
    deadline = time.monotonic() + WAIT_SECONDS
    while not wb_common._active_tasks[session_id].done():
        assert time.monotonic() < deadline, "the run is still going"
        time.sleep(0.01)
    return session_id


def _assert_only_the_end(answer: tuple[int, Any], session_id: str, status: str) -> None:
    code, data = answer
    assert code == 200, data
    assert data["status"] == status
    others = {key: value for key, value in data.items() if key not in ("session_id", "status")}
    assert {"current_block", "progress"} <= set(others)
    assert set(others.values()) == {None}
    assert data["session_id"] == session_id


class TestASessionThatIsGone:
    """Its end is still told, with nothing else of it."""

    @pytest.mark.parametrize("status", ["passed", "failed", "stopped", "skipped"])
    def test_an_ended_session_that_was_cleared_keeps_its_end(
        self, canvas: Canvas, status: str
    ) -> None:
        session_id = str(uuid.uuid4())
        wb_common._workbench_sessions[session_id] = {
            "session_id": session_id,
            "status": status,
            "execution_id": None,
        }
        wb_common._user_active_session[wb_common.DEFAULT_USER_ID] = session_id
        wb_common._notify_terminal(session_id, status)
        assert _status(canvas.client, session_id)[1]["status"] == status

        canvas.clear()

        _assert_only_the_end(_status(canvas.client, session_id), session_id, status)

    @pytest.mark.parametrize("choices", [None, CLEAR_EVERYTHING], ids=["close", "reset"])
    def test_a_session_cleared_under_its_run_reads_stopped(
        self, canvas: Canvas, choices: Any
    ) -> None:
        session_id = _paused(canvas)

        canvas.clear(choices)

        _assert_only_the_end(_status(canvas.client, session_id), session_id, "stopped")

    def test_a_session_another_test_replaced_keeps_its_end(self, canvas: Canvas) -> None:
        first = _passed(canvas)
        second = _passed(canvas)
        assert first not in wb_common._workbench_sessions

        _assert_only_the_end(_status(canvas.client, first), first, "passed")

        assert _status(canvas.client, second)[1]["progress"] is not None


class TestASessionThisStartNeverHad:
    """Only that answers 404."""

    def test_an_end_of_before_a_restart_is_unknown_after_it(self) -> None:
        with started_app() as client:
            canvas = Canvas(client)
            session_id = _passed(canvas)
            canvas.clear()
            assert _status(client, session_id)[0] == 200

        with started_app() as client:
            answer = _status(client, session_id)

        assert answer == (404, f"Workbench session '{session_id}' not found or expired")

    def test_the_newest_thousand_ends_are_remembered(self, canvas: Canvas) -> None:
        sessions = [str(uuid.uuid4()) for _ in range(REMEMBERED + 1)]
        for session_id in sessions:
            wb_common._workbench_sessions[session_id] = {
                "session_id": session_id,
                "status": "passed",
                "execution_id": None,
            }
            wb_common._notify_terminal(session_id, "passed")
            del wb_common._workbench_sessions[session_id]

        codes = [_status(canvas.client, sessions[place])[0] for place in (0, 1, REMEMBERED)]

        assert codes == [404, 200, 200]
