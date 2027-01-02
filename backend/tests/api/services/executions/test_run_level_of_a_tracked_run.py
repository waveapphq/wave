"""A run started outside the Workbench keeps the Run Log Level it started with (REQ-4.7.18)."""

import asyncio
from collections.abc import Callable
from typing import Any

import httpx
import pytest

from tests.api.services.executions.test_workbench_start_between_tests import (  # noqa: F401
    WAIT_SECONDS,
    _ended,
    _held_gap,
    _log_plugin_and_controls,
    _start_tracked,
    _two_tests_in,
    environment_id,
    http,
)
from wavecore.api.services.executions import _storage as exec_storage


async def _save_level(http: httpx.AsyncClient, level: str) -> None:  # noqa: F811
    response = await http.put("/settings/log-level", json={"run_level": level})
    assert response.status_code == 200, response.text


def _levels(execution_id: str) -> list[set[str]]:
    """The levels each Test's lines were written at, in run order."""
    return [
        {line["level"] for line in exec_storage._load_test_logs(execution_id, run["run_id"])}
        for run in exec_storage._load_runs(execution_id)
    ]


@pytest.mark.parametrize("entity_type", ["suite", "regression"])
class TestALevelSavedDuringARun:
    async def test_the_tests_still_to_run_keep_the_starting_level(
        self,
        http: httpx.AsyncClient,  # noqa: F811
        environment_id: str,  # noqa: F811
        load_config: Callable[..., Any],
        entity_type: str,
    ) -> None:
        load_config({"logging": {"run_level": "INFO"}})
        entity_id = _two_tests_in(entity_type)
        async with _held_gap() as gap:
            execution_id = await _start_tracked(http, entity_type, entity_id, environment_id)
            await asyncio.wait_for(gap.reached.wait(), timeout=WAIT_SECONDS)
            await _save_level(http, "DEBUG")
            gap.release.set()
            assert await _ended(execution_id) == "passed"

        assert _levels(execution_id) == [{"INFO"}, {"INFO"}]

    async def test_the_banners_keep_the_starting_level(
        self,
        http: httpx.AsyncClient,  # noqa: F811
        environment_id: str,  # noqa: F811
        load_config: Callable[..., Any],
        entity_type: str,
    ) -> None:
        load_config({"logging": {"run_level": "INFO"}})
        entity_id = _two_tests_in(entity_type)
        async with _held_gap() as gap:
            execution_id = await _start_tracked(http, entity_type, entity_id, environment_id)
            await asyncio.wait_for(gap.reached.wait(), timeout=WAIT_SECONDS)
            await _save_level(http, "FATAL")
            gap.release.set()
            assert await _ended(execution_id) == "passed"

        banners = [
            row["message"]
            for row in exec_storage._load_chronology(execution_id)
            if row["type"] != "test"
        ]
        assert banners[-1].endswith("finished with status: passed")

    async def test_the_next_run_starts_with_the_saved_level(
        self,
        http: httpx.AsyncClient,  # noqa: F811
        environment_id: str,  # noqa: F811
        load_config: Callable[..., Any],
        entity_type: str,
    ) -> None:
        load_config({"logging": {"run_level": "INFO"}})
        await _save_level(http, "WARN")

        execution_id = await _start_tracked(
            http, entity_type, _two_tests_in(entity_type), environment_id
        )

        assert await _ended(execution_id) == "passed"
        assert _levels(execution_id) == [set(), set()]
        assert [row["type"] for row in exec_storage._load_chronology(execution_id)] == [
            "test",
            "test",
        ]
