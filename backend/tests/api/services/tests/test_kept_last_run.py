"""The last Workbench result of a Test is kept in its folder over a restart (LIST-7, LIST-29)."""

import io
import json
import logging
import os
import time
import uuid
import zipfile
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient

from tests.api.last_run_support import ENDED as TRACKED_END
from tests.api.last_run_support import store_run
from tests.api.open_canvas_support import WAIT_SECONDS, Canvas, fails, quiet, say
from tests.api.save_body_support import Json, started_app
from wavecore.api.services.storage_paths import get_tests_storage_path
from wavecore.api.services.suites import service as suite_service
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.workbench import _common as wb_common

KEPT_FILE = "last_run.yaml"
STARTED = "2026-11-20T09:00:00+00:00"
ENDED = "2026-11-20T09:05:00+00:00"
NEVER = ("never_run", None)


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _kept_path(test_id: str) -> Path:
    return get_tests_storage_path() / test_id / KEPT_FILE


def _kept(test_id: str) -> Json:
    """What the kept file of the Test holds."""
    path = _kept_path(test_id)
    assert path.is_file(), f"no {KEPT_FILE} in {sorted(p.name for p in path.parent.iterdir())}"
    content: Json = yaml.safe_load(path.read_text(encoding="utf-8"))
    return content


def _keep(
    test_id: str, status: str, ended_at: str | None = ENDED, started_at: str = STARTED
) -> str:
    """Put a result in the Test's folder as an earlier start of WAVE left it; its session."""
    session_id = str(uuid.uuid4())
    content = {
        "session_id": session_id,
        "status": status,
        "started_at": started_at,
        "ended_at": ended_at,
    }
    _kept_path(test_id).write_text(yaml.safe_dump(content, sort_keys=False), encoding="utf-8")
    return session_id


def _stored_test(name: str) -> str:
    return str(test_service.create_test({"name": name})["id"])


def _shown(metadata: Json) -> tuple[Any, Any]:
    """The status and Last Run of a row; a Test with no run may carry neither."""
    return metadata.get("status") or "never_run", metadata.get("last_run")


def _row(client: TestClient, test_id: str) -> tuple[Any, Any]:
    """The Test's status and Last Run on the Tests list."""
    rows = client.get("/tests", params={"per_page": 100}).json()["data"]
    (row,) = [row for row in rows if row["id"] == test_id]
    return _shown(row["metadata"])


def _logged(record: logging.LogRecord) -> str:
    """A log line as it reads in the log, the traceback included."""
    return logging.Formatter().format(record)


def _run_over(session_id: str) -> None:
    """Wait until the run's task has written everything it writes at its end."""
    deadline = time.monotonic() + WAIT_SECONDS
    while not wb_common._active_tasks[session_id].done():
        assert time.monotonic() < deadline, "the run is still going"
        time.sleep(0.01)


def _run(canvas: Canvas, test_id: str, **extra: Any) -> str:
    session_id = canvas.start(test_id, **extra)
    _run_over(session_id)
    return session_id


def _paused_run(canvas: Canvas) -> tuple[str, str]:
    """A saved Test whose run stands at a breakpoint: the Test and the session."""
    test_id = canvas.test(say("one", "first"), quiet())
    session_id = canvas.start(test_id, breakpoints=["quiet"])
    canvas.reaches(session_id, ["paused"])
    return test_id, session_id


@pytest.fixture
def canvas() -> Iterator[Canvas]:
    with started_app() as client:
        yield Canvas(client)


class TestWhatIsWritten:
    """At the start and at the end of a run, in the Test's folder."""

    def test_a_run_that_goes_is_kept_as_running(self, canvas: Canvas) -> None:
        test_id, session_id = _paused_run(canvas)
        assert _row(canvas.client, test_id)[0] == "running"

        kept = _kept(test_id)

        assert kept == {
            "session_id": session_id,
            "status": "running",
            "started_at": _row(canvas.client, test_id)[1],
            "ended_at": None,
        }

    @pytest.mark.parametrize("status", ["passed", "failed"])
    def test_a_finished_run_is_kept_with_its_end(self, canvas: Canvas, status: str) -> None:
        test_id = canvas.test(say("one", "first") if status == "passed" else fails())
        before = _now()
        session_id = _run(canvas, test_id)
        assert _row(canvas.client, test_id)[0] == status

        kept = _kept(test_id)

        assert set(kept) == {"session_id", "status", "started_at", "ended_at"}
        assert (kept["session_id"], kept["status"]) == (session_id, status)
        assert before <= kept["started_at"] <= kept["ended_at"] <= _now()
        assert _row(canvas.client, test_id) == (status, kept["ended_at"])

    def test_a_run_the_person_stopped_is_kept_as_stopped(self, canvas: Canvas) -> None:
        test_id, session_id = _paused_run(canvas)
        assert canvas.client.post(f"/workbench/{session_id}/stop").status_code == 200
        _run_over(session_id)

        kept = _kept(test_id)

        assert (kept["session_id"], kept["status"]) == (session_id, "stopped")
        assert _row(canvas.client, test_id) == ("stopped", kept["ended_at"])

    def test_a_skipped_run_is_kept_as_skipped(self, canvas: Canvas) -> None:
        test_id, session_id = _paused_run(canvas)
        wb_common._workbench_sessions[session_id]["status"] = "skipped"
        wb_common._notify_terminal(session_id, "skipped")

        kept = _kept(test_id)

        assert (kept["status"], kept["ended_at"] is not None) == ("skipped", True)

    def test_a_session_cleared_under_its_run_is_kept_as_stopped(self, canvas: Canvas) -> None:
        test_id, session_id = _paused_run(canvas)
        task = wb_common._active_tasks[session_id]
        before = _now()
        canvas.clear()
        while not task.done():
            time.sleep(0.01)

        kept = _kept(test_id)

        assert (kept["session_id"], kept["status"]) == (session_id, "stopped")
        assert before <= kept["ended_at"] <= _now()
        assert _row(canvas.client, test_id) == ("stopped", kept["ended_at"])

    @pytest.mark.parametrize("part", ["single_node_id", "start_node_id"])
    def test_a_run_of_a_part_of_the_test_is_kept(self, canvas: Canvas, part: str) -> None:
        test_id = canvas.test(say("one", "first"), say("two", "second"))
        session_id = _run(canvas, test_id, **{part: "two"})

        kept = _kept(test_id)

        assert (kept["session_id"], kept["status"]) == (session_id, "passed")

    def test_a_test_of_a_suite_run_is_kept_and_a_tracked_run_of_one_test_is_not(
        self, canvas: Canvas
    ) -> None:
        in_suite, alone = canvas.test(say("a", "x")), canvas.test(say("b", "y"))
        suite = suite_service.create_suite({"name": "Kept Suite", "tests": [in_suite]})
        for entity_type, entity_id in (("test", alone), ("suite", suite["id"])):
            started = canvas.client.post(
                "/executions",
                json={
                    "type": entity_type,
                    "id": entity_id,
                    "environment_id": canvas.environment_id,
                },
            )
            assert started.status_code == 201, started.text
            assert canvas.reaches_execution(started.json()["data"]["id"], ["passed"]) == "passed"

        kept = _kept(in_suite)

        assert kept["status"] == "passed"
        assert _row(canvas.client, in_suite) == ("passed", kept["ended_at"])
        assert not _kept_path(alone).exists()
        assert _row(canvas.client, alone)[0] == "passed"

    def test_a_function_opened_on_its_own_is_kept_nowhere(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "first"))
        _run(canvas, test_id)
        assert _kept(test_id)["status"] == "passed"

        _run_over(canvas.run_function(canvas.function(say("inner", "inside"))))

        assert [*get_tests_storage_path().rglob(KEPT_FILE)] == [_kept_path(test_id)]

    def test_a_run_never_brings_back_the_folder_of_a_deleted_test(self, canvas: Canvas) -> None:
        test_id, session_id = _paused_run(canvas)
        assert _kept(test_id)["status"] == "running"
        folder = _kept_path(test_id).parent
        for file in folder.iterdir():
            file.unlink()
        folder.rmdir()

        canvas.client.post(f"/workbench/{session_id}/stop")
        _run_over(session_id)

        assert not folder.exists()

    def test_a_failed_write_is_logged_and_the_run_goes_on(
        self,
        canvas: Canvas,
        monkeypatch: pytest.MonkeyPatch,
        wavecore_log: list[logging.LogRecord],
    ) -> None:
        test_id = canvas.test(say("one", "first"))
        real_replace = os.replace
        refused: list[Path] = []

        def replace(source: Any, target: Any, **kwargs: Any) -> None:
            if Path(target).name == KEPT_FILE:
                refused.append(Path(target))
                raise OSError("No space left on device")
            real_replace(source, target, **kwargs)

        monkeypatch.setattr(os, "replace", replace)

        session_id = _run(canvas, test_id)

        assert refused
        assert set(refused) == {_kept_path(test_id)}
        assert any(
            record.levelno >= logging.WARNING
            and any(text in _logged(record) for text in ("No space left on device", test_id))
            for record in wavecore_log
        )
        assert canvas.status(session_id) == "passed"
        assert _row(canvas.client, test_id)[0] == "passed"


class TestWhatAStartReads:
    """A start of WAVE reads each kept result once and settles the runs that were cut off."""

    @pytest.mark.parametrize("status", ["passed", "failed", "stopped", "skipped"])
    def test_a_finished_result_is_on_every_list_again(self, status: str) -> None:
        from wavecore.mcp.tools import discover

        test_id = _stored_test("Ran Before The Restart")
        suite = suite_service.create_suite({"name": "Holds It", "tests": [test_id]})
        _keep(test_id, status)

        with started_app() as client:
            row = _row(client, test_id)
            (member,) = client.get(f"/suites/{suite['id']}/tests").json()["data"]
            (listed,) = [item for item in discover.list_tests() if item["id"] == test_id]

        assert row == (status, ENDED)
        assert _shown(member["metadata"]) == (status, ENDED)
        assert listed["status"] == status

    def test_every_cut_off_run_reads_stopped_at_the_time_of_the_start(self) -> None:
        cut_off = [_stored_test(f"Cut Off {n}") for n in range(3)]
        sessions = {test_id: _keep(test_id, "running", None) for test_id in cut_off}
        passed, never = _stored_test("Passed Before"), _stored_test("Never Ran")
        _keep(passed, "passed")
        before = _now()

        with started_app() as client:
            after = _now()
            rows = {test_id: _row(client, test_id) for test_id in [*cut_off, passed, never]}

        assert [rows[test_id][0] for test_id in cut_off] == ["stopped"] * 3
        for test_id in cut_off:
            assert before <= rows[test_id][1] <= after
            assert _kept(test_id) == {
                "session_id": sessions[test_id],
                "status": "stopped",
                "started_at": STARTED,
                "ended_at": rows[test_id][1],
            }
        assert rows[passed] == ("passed", ENDED)
        assert rows[never] == NEVER

    def test_a_later_start_leaves_the_time_of_the_first_one(self) -> None:
        test_id = _stored_test("Two Restarts")
        _keep(test_id, "running", None)
        with started_app() as client:
            first = _row(client, test_id)
        assert first[0] == "stopped"

        with started_app() as client:
            second = _row(client, test_id)

        assert second == first

    @pytest.mark.parametrize(
        "content",
        [b"{", b"", b"- a\n- list\n", b"\xff\xfe\x00"],
        ids=["yaml", "empty", "list", "bytes"],
    )
    def test_an_unreadable_file_is_skipped_with_a_log_line(
        self, content: bytes, wavecore_log: list[logging.LogRecord]
    ) -> None:
        broken, good = _stored_test("Broken File"), _stored_test("Good File")
        _kept_path(broken).write_bytes(content)
        _keep(good, "failed")

        with started_app() as client:
            rows = (_row(client, broken), _row(client, good))

        assert rows == (NEVER, ("failed", ENDED))
        assert any(broken in _logged(record) for record in wavecore_log)

    def test_the_newer_of_the_kept_result_and_the_tracked_run_shows(self) -> None:
        kept_newer, tracked_newer = _stored_test("Kept Newer"), _stored_test("Tracked Newer")
        for test_id in (kept_newer, tracked_newer):
            store_run("test", test_id, "passed")
        _keep(kept_newer, "failed")
        _keep(tracked_newer, "failed", "2026-10-01T09:05:00+00:00", "2026-10-01T09:00:00+00:00")

        with started_app() as client:
            rows = (_row(client, kept_newer), _row(client, tracked_newer))

        assert rows == (("failed", ENDED), ("passed", TRACKED_END))

    def test_a_run_going_when_wave_stops_reads_stopped_at_the_next_start(self) -> None:
        with started_app() as client:
            test_id, _session_id = _paused_run(Canvas(client))
        before = _now()

        with started_app() as client:
            status, last_run = _row(client, test_id)

        assert status == "stopped"
        assert before <= last_run <= _now()
        assert _kept(test_id)["ended_at"] == last_run


def _texts_of(content: bytes) -> str:
    """A download as text: the names and the contents of an archive's files, or the file itself."""
    if not zipfile.is_zipfile(io.BytesIO(content)):
        return content.decode("utf-8")
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        return "\n".join(f"{name}\n{archive.read(name).decode()}" for name in archive.namelist())


class TestWhatHappensToTheFile:
    """It goes with the Test and never travels, and it never changes the Test."""

    @staticmethod
    def _ran(canvas: Canvas) -> tuple[str, Json]:
        """A Test that passed on the canvas, with what its folder keeps."""
        test_id = canvas.test(say("one", "first"))
        _run(canvas, test_id)
        kept = _kept(test_id)
        assert kept["status"] == "passed"
        return test_id, kept

    @staticmethod
    def _name(client: TestClient, test_id: str) -> str:
        return str(client.get(f"/tests/{test_id}").json()["data"]["name"])

    def _import(self, client: TestClient, name: str, content: bytes, how: str) -> str:
        """Import the exported Test over the stored one or beside it; the imported Test's id."""
        response = client.post(
            "/tests/import",
            data={"conflict_resolutions": json.dumps({name: how})},
            files={"file": ("test.yaml", content, "application/x-yaml")},
        )
        assert response.status_code == 200, response.text
        (imported,) = response.json()["data"]["imported"]
        return str(imported["id"])

    def test_a_deleted_test_takes_it_along(self, canvas: Canvas) -> None:
        test_id, _kept_before = self._ran(canvas)
        canvas.clear()

        assert canvas.client.delete(f"/tests/{test_id}").status_code == 204

        assert not _kept_path(test_id).parent.exists()

    def test_a_duplicate_has_none(self, canvas: Canvas) -> None:
        test_id, _kept_before = self._ran(canvas)

        clone = canvas.client.post(f"/tests/{test_id}/clone", json={})

        assert clone.status_code == 201, clone.text
        clone_id = clone.json()["data"]["id"]
        assert not _kept_path(clone_id).exists()
        assert _row(canvas.client, clone_id) == NEVER

    def test_an_export_and_a_backup_leave_it_out(self, canvas: Canvas) -> None:
        test_id, kept = self._ran(canvas)

        export = canvas.client.get(f"/tests/{test_id}/export")
        backup = canvas.client.post("/api/backup/create", json={"entity_types": ["tests"]})

        assert (export.status_code, backup.status_code) == (200, 200)
        for content in (_texts_of(export.content), _texts_of(backup.content)):
            assert self._name(canvas.client, test_id) in content
            assert KEPT_FILE not in content
            assert kept["session_id"] not in content

    def test_an_import_over_the_test_keeps_it(self, canvas: Canvas) -> None:
        test_id, kept = self._ran(canvas)
        name = self._name(canvas.client, test_id)
        exported = canvas.client.get(f"/tests/{test_id}/export").content

        assert self._import(canvas.client, name, exported, "overwrite") == test_id

        assert _kept(test_id) == kept
        assert _row(canvas.client, test_id) == ("passed", kept["ended_at"])

    def test_an_import_as_a_new_test_has_none(self, canvas: Canvas) -> None:
        test_id, _kept_before = self._ran(canvas)
        name = self._name(canvas.client, test_id)
        exported = canvas.client.get(f"/tests/{test_id}/export").content

        new_id = self._import(canvas.client, name, exported, "rename")

        assert new_id != test_id
        assert not _kept_path(new_id).exists()
        assert _row(canvas.client, new_id) == NEVER

    def test_a_run_leaves_the_test_its_version_and_its_update_time(self, canvas: Canvas) -> None:
        test_id = canvas.test(say("one", "first"))
        files = [_kept_path(test_id).parent / name for name in ("test.yaml", "versions.yaml")]
        before = [file.read_bytes() for file in files]

        _run(canvas, test_id)

        assert _kept(test_id)["status"] == "passed"
        assert [file.read_bytes() for file in files] == before
