"""Lines, files and sessions belong to the open canvas and go when it closes (REQ-3.4.2.7)."""

import time
import uuid
from collections.abc import Callable, Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.open_canvas_support import (
    CLEAR_EVERYTHING,
    ENDED,
    WAIT_SECONDS,
    Canvas,
    data_of,
    quiet,
    say,
    waits,
)
from tests.api.save_body_support import Json, started_app
from wavecore.api.services import log_streaming_service
from wavecore.api.services.storage_paths import get_artifacts_storage_path
from wavecore.api.services.workbench import _common as workbench_common


@pytest.fixture(autouse=True)
def _no_lines_of_another_test() -> Iterator[None]:
    log_streaming_service._session_logs.clear()
    yield
    log_streaming_service._session_logs.clear()


@pytest.fixture
def canvas(load_config: Callable[..., Any]) -> Iterator[Canvas]:
    load_config({"logging": {"run_level": "INFO"}})
    with started_app() as client:
        yield Canvas(client)


def _keep(*names: str) -> Json:
    """The reset choices with the named ones not ticked."""
    return {**CLEAR_EVERYTHING, **dict.fromkeys(names, False)}


def _history(client: TestClient, session_id: str) -> list[str]:
    """The older lines the server still gives a console that asks for the session's."""
    lines: list[str] = []
    topic = f"log:{session_id}"
    with client.websocket_connect("/ws") as socket:
        socket.send_json({"type": "subscribe", "topic": topic, "level": "DEBUG"})
        while (event := socket.receive_json())["type"] != "subscribed":
            if event.get("topic") == topic:
                lines += [entry["message"] for entry in event["payload"]["entries"]]
    return lines


def _paged_history(client: TestClient, session_id: str) -> list[str]:
    """What a console holds after it scrolled back page by page to the first line."""
    lines: list[str] = []
    topic = f"log:{session_id}"
    with client.websocket_connect("/ws") as socket:
        socket.send_json({"type": "subscribe", "topic": topic, "level": "INFO"})
        page = socket.receive_json()["payload"]
        assert socket.receive_json()["type"] == "subscribed"
        while True:
            lines = [entry["message"] for entry in page["entries"]] + lines
            if not page["hasMore"]:
                return lines
            older = {"type": "request_history", "topic": topic, "cursor": page["cursor"]}
            socket.send_json(older)
            page = socket.receive_json()["payload"]


def _wait_until(reached: Callable[[], bool]) -> None:
    deadline = time.monotonic() + WAIT_SECONDS
    while not reached():
        assert time.monotonic() < deadline, "the run never got there"
        time.sleep(0.01)


def _session_folders() -> list[str]:
    root = get_artifacts_storage_path() / "sessions"
    return sorted(folder.name for folder in root.iterdir()) if root.exists() else []


class TestLinesOverRuns:
    def test_the_lines_of_every_run_of_the_canvas_stay(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "first"), say("two", "second"))
        canvas.run(test_id)
        canvas.run(test_id)

        assert canvas.said() == ["first", "second", "first", "second"]

    def test_a_run_from_a_block_adds_its_lines(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "first"), say("two", "second"))
        canvas.run(test_id)
        canvas.run(test_id, start_node_id="two")

        assert canvas.said() == ["first", "second", "second"]

    def test_a_full_run_keeps_the_lines_and_deletes_the_files_of_the_last_one(
        self, canvas: Canvas
    ) -> None:
        test_id = canvas.test(say("one", "first"))
        canvas.write_file(canvas.run(test_id), "result.txt")
        assert canvas.files() == ["result.txt"]

        canvas.run(test_id)

        assert canvas.said() == ["first", "first"]
        assert canvas.files() == []

    def test_a_console_reads_the_older_lines_of_an_earlier_run(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "first"))
        canvas.run(test_id)
        last = canvas.run(test_id)

        assert _history(canvas.client, last).count("first") == 2

    def test_paging_back_reaches_the_first_line_of_the_first_run(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "said once a run"))
        first = canvas.run(test_id)
        for number in range(150):
            log_streaming_service.add_log(first, "INFO", f"line {number}", "Plugin")
        last = canvas.run(test_id)

        lines = _paged_history(canvas.client, last)

        assert lines.count("said once a run") == 2
        assert [line for line in lines if line.startswith("line ")] == [
            f"line {number}" for number in range(150)
        ]

    def test_another_test_takes_the_place_of_the_open_one(self, canvas: Canvas) -> None:
        canvas.run(canvas.test(say("one", "of the first Test")))
        canvas.run(canvas.test(say("one", "of the second Test")))

        assert canvas.said() == ["of the second Test"]

    def test_a_test_opened_after_a_function_shows_none_of_its_lines(self, canvas: Canvas) -> None:
        canvas.run_function(canvas.function(say("one", "of the Function")))
        canvas.run(canvas.test(say("one", "of the Test")))

        assert canvas.said() == ["of the Test"]


class TestClosingTheCanvas:
    """DELETE /workbench/session with no body is the close."""

    @pytest.mark.parametrize("opened", ["test", "function"])
    def test_the_lines_of_every_run_go(self, canvas: Canvas, opened: str) -> None:
        if opened == "test":
            test_id = canvas.test(say("one", "first"))
            sessions = [canvas.run(test_id), canvas.run(test_id)]
        else:
            function_id = canvas.function(say("one", "first"))
            sessions = [canvas.run_function(function_id), canvas.run_function(function_id)]
        assert "first" in _history(canvas.client, sessions[-1])

        canvas.clear()

        assert [_history(canvas.client, session) for session in sessions] == [[], []]
        assert canvas.said() == []

    def test_the_sessions_of_earlier_runs_go(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "first"))
        sessions = [canvas.run(test_id), canvas.run(test_id)]

        canvas.clear()

        ends = [data_of(canvas.client.get(f"/workbench/{session}/status")) for session in sessions]
        # A session that is gone answers its end status alone.
        assert [(end["status"], end["progress"]) for end in ends] == [("passed", None)] * 2

    def test_the_files_go(self, canvas: Canvas) -> None:
        canvas.write_file(canvas.run(canvas.test(say("one", "first"))), "result.txt")
        assert canvas.files() == ["result.txt"]

        canvas.clear()

        assert canvas.files() == []
        assert _session_folders() == []

    def test_the_task_that_sends_the_lines_ends(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "first"))
        session_id = str(uuid.uuid4())
        with canvas.client.websocket_connect("/ws") as socket:
            socket.send_json({"type": "subscribe", "topic": f"log:{session_id}"})
            assert socket.receive_json()["type"] == "subscribed"
            canvas.run(test_id, session_id=session_id)
            assert session_id in log_streaming_service._session_drainers

            canvas.clear()

            assert session_id not in log_streaming_service._session_drainers

    @pytest.mark.parametrize("choices", [None, CLEAR_EVERYTHING], ids=["close", "reset"])
    def test_a_console_hears_both_reset_lines_before_the_session_is_freed(
        self, canvas: Canvas, choices: Json | None
    ) -> None:
        test_id = canvas.test(waits("wait", 20_000))
        name = data_of(canvas.client.get(f"/tests/{test_id}"))["name"]
        session_id = str(uuid.uuid4())
        topic = f"log:{session_id}"
        with canvas.client.websocket_connect("/ws") as socket:
            socket.send_json({"type": "subscribe", "topic": topic, "level": "WARN"})
            while socket.receive_json()["type"] != "subscribed":
                pass
            canvas.start(test_id, session_id=session_id)
            states = workbench_common._workbench_sessions[session_id]["block_states"]
            _wait_until(lambda: states.get("wait") == "running")
            run = workbench_common._active_tasks[session_id]
            assert session_id in log_streaming_service._session_drainers

            canvas.clear(choices)

            _wait_until(run.done)
            _wait_until(lambda: session_id not in log_streaming_service._session_drainers)
            # The answer to a second subscription stands behind every line sent so far.
            socket.send_json({"type": "subscribe", "topic": f"workbench:{session_id}"})
            heard: list[tuple[str, str]] = []
            while (event := socket.receive_json())["type"] != "subscribed":
                if event.get("topic") == topic:
                    heard.append((event["payload"]["level"], event["payload"]["message"]))

        assert heard == [
            ("WARN", "Stopped because the session was reset"),
            ("WARN", f"Test '{name}' stopped because the session was reset"),
        ]
        held = (
            log_streaming_service._session_logs,
            log_streaming_service._session_managers,
            log_streaming_service._session_drainers,
            log_streaming_service._session_queues,
        )
        assert [session_id in state for state in held] == [False] * 4

    def test_kept_lines_and_files_go_when_the_canvas_closes(self, canvas: Canvas) -> None:
        canvas.write_file(canvas.run(canvas.test(say("one", "first"))), "result.txt")
        canvas.clear(_keep("console_logs", "files"))
        assert (canvas.said(), canvas.files()) == (["first"], ["result.txt"])

        response = canvas.client.delete("/workbench/session")

        assert response.status_code == 200, response.text
        assert (canvas.said(), canvas.files()) == ([], [])
        assert _session_folders() == []


class TestResetByChoice:
    """DELETE /workbench/session with the choices of the Reset window (REQ-5.2.1.23)."""

    @pytest.fixture
    def test_id(self, canvas: Canvas) -> str:
        """An open Test whose one run left a line and a file."""
        test_id = canvas.test(say("one", "first"))
        canvas.write_file(canvas.run(test_id), "result.txt")
        assert canvas.files() == ["result.txt"]
        return test_id

    @pytest.mark.parametrize(
        ("kept", "lines", "files"),
        [
            pytest.param((), [], [], id="everything-cleared"),
            pytest.param(("console_logs",), ["first"], [], id="logs-kept"),
            pytest.param(("files",), [], ["result.txt"], id="files-kept"),
            pytest.param(("console_logs", "files"), ["first"], ["result.txt"], id="both-kept"),
        ],
    )
    @pytest.mark.usefixtures("test_id")
    def test_only_what_is_ticked_goes(
        self, canvas: Canvas, kept: tuple[str, ...], lines: list[str], files: list[str]
    ) -> None:
        canvas.clear(_keep(*kept))

        assert canvas.said() == lines
        assert canvas.files() == files

    @pytest.mark.usefixtures("test_id")
    def test_the_run_state_goes_whatever_is_kept(self, canvas: Canvas) -> None:
        canvas.clear(_keep(*CLEAR_EVERYTHING))

        assert canvas.said() == ["first"]
        assert canvas.client.get("/workbench/session").json()["data"] is None

    def test_kept_files_are_there_for_the_next_run(self, canvas: Canvas, test_id: str) -> None:
        canvas.clear(_keep("files"))

        session_id = canvas.run(test_id)

        assert canvas.files() == ["result.txt"]
        assert (canvas.folder(session_id) / "result.txt").is_file()

    def test_kept_lines_stand_before_those_of_the_next_run(
        self, canvas: Canvas, test_id: str
    ) -> None:
        canvas.clear(_keep("console_logs"))

        canvas.run(test_id)

        assert canvas.said() == ["first", "first"]

    def test_kept_files_go_with_a_run_started_outside_the_workbench(
        self, canvas: Canvas, test_id: str
    ) -> None:
        [kept] = _session_folders()
        canvas.clear(_keep("files"))
        assert canvas.files() == ["result.txt"]
        body = {"type": "test", "id": test_id, "environment_id": canvas.environment_id}

        started = canvas.client.post("/executions", json=body)

        assert started.status_code == 201, started.text
        canvas.reaches_execution(started.json()["data"]["id"], ENDED)
        assert "result.txt" not in canvas.files()
        assert not canvas.folder(kept).exists()

    def test_kept_lines_outlast_the_run_the_reset_ends(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "before the reset"), quiet())
        session_id = canvas.start(test_id, breakpoints=["quiet"])
        canvas.reaches(session_id, ["paused"])
        run = workbench_common._active_tasks[session_id]

        canvas.clear(_keep("console_logs"))

        deadline = time.monotonic() + WAIT_SECONDS
        while not run.done():
            assert time.monotonic() < deadline, "the run is still going"
            time.sleep(0.01)
        end = data_of(canvas.client.get(f"/workbench/{session_id}/status"))
        assert (end["status"], end["progress"]) == ("stopped", None)
        assert canvas.said()[:1] == ["before the reset"]


class TestResetWithTheRun:
    """`reset` on a run start clears and starts in one request."""

    @pytest.fixture(params=["test", "function"])
    def run(self, canvas: Canvas, request: pytest.FixtureRequest) -> Callable[..., str]:
        """Runs the open Test, or the Function opened on its own; one run left a line and a file."""
        block = say("one", "first")
        if request.param == "test":
            test_id = canvas.test(block)
            runs: Callable[..., str] = lambda **extra: canvas.run(test_id, **extra)  # noqa: E731
        else:
            function_id = canvas.function(block)
            runs = lambda **extra: canvas.run_function(function_id, **extra)  # noqa: E731
        canvas.write_file(runs(), "result.txt")
        assert canvas.files() == ["result.txt"]
        return runs

    def test_everything_ticked_leaves_only_the_new_run(
        self, canvas: Canvas, run: Callable[..., str]
    ) -> None:
        run(reset=CLEAR_EVERYTHING)

        assert canvas.said() == ["first"]
        assert canvas.files() == []

    def test_unticked_logs_and_files_stay(self, canvas: Canvas, run: Callable[..., str]) -> None:
        session_id = run(reset=_keep("console_logs", "files"))

        assert canvas.said() == ["first", "first"]
        assert canvas.files() == ["result.txt"]
        assert (canvas.folder(session_id) / "result.txt").is_file()

    def test_a_start_that_is_refused_clears_nothing(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "first"))
        session_id = canvas.run(test_id)
        canvas.write_file(session_id, "result.txt")

        refused = canvas.client.post(
            "/workbench/run",
            json={
                "test_id": test_id,
                "environment_id": str(uuid.uuid4()),
                "reset": CLEAR_EVERYTHING,
            },
        )

        assert refused.status_code == 404, refused.text
        assert canvas.files() == ["result.txt"]
        assert canvas.status(session_id) == "passed"
        assert canvas.said() == ["first"]

    def test_a_start_during_a_run_is_refused_and_clears_nothing(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "first"), quiet())
        session_id = canvas.start(test_id, breakpoints=["quiet"])
        canvas.reaches(session_id, ["paused"])
        before = canvas.said()
        assert before[0] == "first"

        refused = canvas.post_run(test_id, reset=CLEAR_EVERYTHING)

        assert refused.status_code == 409, refused.text
        assert canvas.status(session_id) == "paused"
        assert canvas.said() == before


class TestShutdown:
    def test_nothing_of_the_canvas_outlives_the_server(
        self, load_config: Callable[..., Any]
    ) -> None:
        load_config({"logging": {"run_level": "INFO"}})
        session_id = str(uuid.uuid4())
        with started_app() as client:
            canvas = Canvas(client)
            test_id = canvas.test(say("one", "first"))
            sessions = [canvas.run(test_id), session_id]
            with client.websocket_connect("/ws") as socket:
                socket.send_json({"type": "subscribe", "topic": f"log:{session_id}"})
                assert socket.receive_json()["type"] == "subscribed"
                canvas.run(test_id, session_id=session_id)
            canvas.write_file(session_id, "result.txt")
            assert _session_folders() == [session_id]
            assert [bool(log_streaming_service.get_logs(sid)) for sid in sessions] == [True, True]

        assert [log_streaming_service.get_logs(sid) for sid in sessions] == [[], []]
        assert _session_folders() == []
        assert session_id not in log_streaming_service._session_drainers

    def test_files_kept_by_a_reset_do_not_outlive_the_server(
        self, load_config: Callable[..., Any]
    ) -> None:
        load_config({"logging": {"run_level": "INFO"}})
        with started_app() as client:
            canvas = Canvas(client)
            canvas.write_file(canvas.run(canvas.test(say("one", "first"))), "result.txt")
            canvas.clear(_keep("files"))
            assert canvas.files() == ["result.txt"]

        assert _session_folders() == []
