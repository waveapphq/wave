"""GET /executions/{id}/logs filters before it cuts a page, and counts every line (REQ-3.4.2.7)."""

import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from wavecore.api.services.executions import _storage as exec_storage

LEVELS = ["DEBUG", "INFO", "WARN", "ERROR", "FATAL"]
RUNS = ("run-a", "run-b")
QUIET_LINES = 150

Entry = dict[str, Any]


@pytest.fixture
def client() -> TestClient:
    from wavecore.api.app import app

    return TestClient(app)


def _line(level: str, message: str, source: str = "Log : Say it") -> Entry:
    return {
        "id": str(uuid.uuid4()),
        "timestamp": "2026-06-10T11:06:52.000Z",
        "level": level,
        "message": message,
        "source": source,
        "blockId": None,
    }


@pytest.fixture
def execution_id(temp_storage_path: Path) -> Iterator[str]:
    """A finished Suite run: each Test writes two errors, then more INFO lines than one page."""
    exec_storage._clear_storage()
    held = str(uuid.uuid4())
    record = {
        "id": held,
        "entity_type": "suite",
        "entity_id": str(uuid.uuid4()),
        "status": "failed",
    }
    exec_storage._execution_storage[held] = record
    exec_storage._save_execution(record)
    exec_storage._append_chronology(
        held, {"type": "suite", **_line("INFO", "Suite started", "SYSTEM")}
    )
    for run_id in RUNS:
        exec_storage._append_chronology(held, {"type": "test", "run_id": run_id})
        exec_storage._append_log(held, run_id, _line("ERROR", f"bad in {run_id}"))
        exec_storage._append_log(held, run_id, _line("FATAL", f"halt in {run_id}", "SYSTEM"))
        exec_storage._append_log(held, run_id, _line("DEBUG", f"detail in {run_id}"))
        for number in range(QUIET_LINES):
            exec_storage._append_log(held, run_id, _line("INFO", f"{run_id} {number}"))
    yield held
    exec_storage._clear_storage()


ERROR_MESSAGES = ["bad in run-a", "halt in run-a", "bad in run-b", "halt in run-b"]
ALL_LINES = 1 + len(RUNS) * (QUIET_LINES + 3)


def _read(client: TestClient, execution_id: str, **query: Any) -> Entry:
    response = client.get(f"/executions/{execution_id}/logs", params=query)
    assert response.status_code == 200, response.text
    data: Entry = response.json()["data"]
    return data


def _messages(answer: Entry) -> list[str]:
    return [entry["message"] for entry in answer["entries"]]


def _every_page(client: TestClient, execution_id: str, **query: Any) -> list[list[str]]:
    """The messages of each page, oldest page first, walked back by the given cursor."""
    pages: list[list[str]] = []
    before: Entry = {}
    while True:
        answer = _read(client, execution_id, **query, **before)
        pages.insert(0, _messages(answer))
        if answer["prev_cursor"] is None:
            return pages
        before = {"before": answer["prev_cursor"]}


class TestFilters:
    def test_a_level_finds_its_lines_behind_a_page_of_lower_ones(
        self, client: TestClient, execution_id: str
    ) -> None:
        unfiltered = _read(client, execution_id, limit=100)
        assert {entry["level"] for entry in unfiltered["entries"]} == {"INFO"}

        answer = _read(client, execution_id, level="ERROR", limit=100)

        assert _messages(answer) == ERROR_MESSAGES
        assert answer["prev_cursor"] is None

    @pytest.mark.parametrize(
        "other",
        [
            pytest.param({}, id="alone"),
            pytest.param({"level": "FATAL"}, id="with-fatal-shown"),
            pytest.param({"system_logs": False}, id="with-system-logs-off"),
        ],
    )
    def test_errors_only_shows_every_error_whatever_else_is_set(
        self, client: TestClient, execution_id: str, other: Entry
    ) -> None:
        answer = _read(client, execution_id, errors_only=True, limit=100, **other)

        assert _messages(answer) == ERROR_MESSAGES
        assert answer["visible"] == answer["errors"] == len(ERROR_MESSAGES)

    def test_without_system_logs_their_lines_go(
        self, client: TestClient, execution_id: str
    ) -> None:
        answer = _read(client, execution_id, system_logs=False, level="WARN")

        assert _messages(answer) == ["bad in run-a", "bad in run-b"]

    def test_filtered_pages_joined_are_every_visible_line_once(
        self, client: TestClient, execution_id: str
    ) -> None:
        pages = _every_page(client, execution_id, level="ERROR", limit=3)

        assert [message for page in pages for message in page] == ERROR_MESSAGES
        assert [] not in pages


class TestCounts:
    def test_an_unfiltered_page_carries_the_counts_of_every_line(
        self, client: TestClient, execution_id: str
    ) -> None:
        answer = _read(client, execution_id, limit=10)

        assert len(answer["entries"]) == 10
        assert answer["prev_cursor"] is not None
        assert answer.get("all") == answer.get("visible") == ALL_LINES
        assert answer["errors"] == len(ERROR_MESSAGES)
        assert answer["lowest_level"] == "DEBUG"

    @pytest.mark.parametrize(
        ("level", "visible"),
        [
            pytest.param("DEBUG", ALL_LINES, id="debug"),
            pytest.param("INFO", ALL_LINES - len(RUNS), id="info"),
            pytest.param("FATAL", len(RUNS), id="fatal"),
        ],
    )
    def test_visible_follows_the_filter_and_the_others_stay(
        self, client: TestClient, execution_id: str, level: str, visible: int
    ) -> None:
        answer = _read(client, execution_id, level=level, limit=1)

        assert (answer.get("all"), answer.get("visible")) == (ALL_LINES, visible)
        assert (answer["errors"], answer["lowest_level"]) == (len(ERROR_MESSAGES), "DEBUG")

    def test_lines_before_the_place_of_clear_console_are_neither_read_nor_counted(
        self, client: TestClient, execution_id: str
    ) -> None:
        first_test = 1 + QUIET_LINES + 3

        answer = _read(client, execution_id, **{"from": first_test}, limit=1000)

        assert _messages(answer)[0] == "bad in run-b"
        assert (answer["all"], answer["errors"]) == (QUIET_LINES + 3, 2)

    def test_with_everything_cleared_nothing_is_left(
        self, client: TestClient, execution_id: str
    ) -> None:
        answer = _read(client, execution_id, **{"from": ALL_LINES})

        assert answer["entries"] == []
        assert (answer["all"], answer["visible"], answer["errors"]) == (0, 0, 0)
        assert answer["prev_cursor"] is None


class TestTheReadAsItIs:
    def test_unfiltered_pages_joined_are_every_line_once(
        self, client: TestClient, execution_id: str
    ) -> None:
        pages = _every_page(client, execution_id, limit=100)

        joined = [message for page in pages for message in page]
        assert len(joined) == len(set(joined)) == ALL_LINES
        assert joined[0] == "Suite started"

    def test_a_page_that_starts_with_the_first_line_of_a_test_leads_to_the_older_ones(
        self, client: TestClient, execution_id: str
    ) -> None:
        pages = _every_page(client, execution_id, limit=QUIET_LINES + 3)

        assert [page[0] for page in pages] == ["Suite started", "bad in run-a", "bad in run-b"]
        assert sum(len(page) for page in pages) == ALL_LINES

    @pytest.mark.parametrize("scope", ["suite", "regression"])
    def test_a_page_that_starts_with_a_banner_between_tests_leads_to_the_older_ones(
        self, client: TestClient, execution_id: str, scope: str
    ) -> None:
        banner = {"type": scope, **_line("INFO", "Between two Tests", "SYSTEM")}
        exec_storage._append_chronology(execution_id, banner)
        exec_storage._append_chronology(execution_id, {"type": "test", "run_id": "run-c"})
        exec_storage._append_log(execution_id, "run-c", _line("INFO", "only line of run-c"))
        newest = _read(client, execution_id, limit=2)
        assert _messages(newest) == ["Between two Tests", "only line of run-c"]

        older = _read(client, execution_id, limit=1000, before=newest["prev_cursor"])

        assert len(older["entries"]) == ALL_LINES
        assert _messages(older)[-1] == f"run-b {QUIET_LINES - 1}"

    def test_a_page_may_hold_a_thousand_lines(self, client: TestClient, execution_id: str) -> None:
        assert len(_read(client, execution_id, limit=1000)["entries"]) == ALL_LINES
