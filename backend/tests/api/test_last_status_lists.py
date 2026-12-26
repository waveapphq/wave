"""The last status on the Tests, Suites and Regressions lists (REQ-5.2.1.35 to REQ-5.2.1.37)."""

from collections.abc import Generator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.last_run_support import ENDED, store_run
from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.regressions import service as regression_service
from wavecore.api.services.suites import service as suite_service
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.workbench import _common as wb_common

STATUS_ORDER = ["running", "passed", "failed", "stopped", "skipped", "never_run"]
# Made in an order that is neither the sort order nor its reverse.
SEED_ORDER = ["never_run", "failed", "skipped", "running", "stopped", "passed"]


@pytest.fixture(autouse=True)
def _no_runs() -> Generator[None, None, None]:
    exec_storage._clear_storage()
    wb_common._clear_sessions_sync()
    yield
    exec_storage._clear_storage()


@pytest.fixture
def client() -> TestClient:
    from wavecore.api.app import app

    return TestClient(app)


def _create(entity_type: str, name: str) -> str:
    if entity_type == "test":
        return str(test_service.create_test({"name": name})["id"])
    if entity_type == "suite":
        return str(suite_service.create_suite({"name": name})["id"])
    return str(regression_service.create_regression({"name": name})["id"])


def _seed_one_per_status(entity_type: str) -> None:
    """One entity per last status, each named by its status."""
    for status in SEED_ORDER:
        entity_id = _create(entity_type, status)
        if status != "never_run":
            store_run(entity_type, entity_id, status)


def _names(client: TestClient, path: str) -> list[str]:
    response = client.get(path)
    assert response.status_code == 200, response.json()
    return [row["name"] for row in response.json()["data"]]


def _regression_row(client: TestClient, regression_id: str) -> dict[str, Any]:
    rows = client.get("/regressions").json()["data"]
    (row,) = [row for row in rows if row["id"] == regression_id]
    return dict(row)


class TestASkippedRegression:
    """A Regression whose last run ended skipped reads skipped, never running."""

    def test_the_list_reads_skipped(self, client: TestClient) -> None:
        regression_id = _create("regression", "All Skipped")
        store_run("regression", regression_id, "skipped")
        row = _regression_row(client, regression_id)
        assert row["last_run"] == ENDED

        assert row["status"] == "skipped"

    def test_the_regression_read_gives_skipped(self, client: TestClient) -> None:
        regression_id = _create("regression", "All Skipped")
        store_run("regression", regression_id, "skipped")
        regression = client.get(f"/regressions/{regression_id}").json()["data"]
        assert regression["last_run"] == ENDED

        assert regression["status"] == "skipped"


class TestTheStatusFilter:
    """Every list takes the six last statuses."""

    @pytest.mark.parametrize("status", ["running", "stopped", "skipped"])
    def test_the_regressions_list_takes_the_status(self, client: TestClient, status: str) -> None:
        _seed_one_per_status("regression")
        assert sorted(_names(client, "/regressions")) == sorted(STATUS_ORDER)

        response = client.get(f"/regressions?status={status}")

        assert response.status_code == 200, response.json()
        assert [row["name"] for row in response.json()["data"]] == [status]

    def test_the_regressions_list_takes_all_six_at_once(self, client: TestClient) -> None:
        _seed_one_per_status("regression")
        assert sorted(_names(client, "/regressions")) == sorted(STATUS_ORDER)

        response = client.get(f"/regressions?status={','.join(STATUS_ORDER)}")

        assert response.status_code == 200, response.json()
        assert sorted(row["name"] for row in response.json()["data"]) == sorted(STATUS_ORDER)

    def test_the_tests_list_filters_by_each_of_the_six(self, client: TestClient) -> None:
        _seed_one_per_status("test")

        found = {status: _names(client, f"/tests?status={status}") for status in STATUS_ORDER}

        assert found == {status: [status] for status in STATUS_ORDER}

    def test_the_suites_list_filters_by_each_of_the_six(self, client: TestClient) -> None:
        _seed_one_per_status("suite")

        found = {status: _names(client, f"/suites?status={status}") for status in STATUS_ORDER}

        assert found == {status: [status] for status in STATUS_ORDER}


class TestTheStatusSort:
    """Running, Passed, Failed, Stopped, Skipped, Never Run on every list."""

    @pytest.mark.parametrize(
        ("entity_type", "path"),
        [("test", "/tests"), ("suite", "/suites"), ("regression", "/regressions")],
    )
    def test_the_list_sorts_by_the_status_order_both_ways(
        self, client: TestClient, entity_type: str, path: str
    ) -> None:
        _seed_one_per_status(entity_type)
        assert sorted(_names(client, path)) == sorted(STATUS_ORDER)

        by_status = "sort=status:" if path == "/regressions" else "sort_by=status&sort_order="
        ascending = _names(client, f"{path}?{by_status}asc")
        descending = _names(client, f"{path}?{by_status}desc")

        assert (ascending, descending) == (STATUS_ORDER, STATUS_ORDER[::-1])
