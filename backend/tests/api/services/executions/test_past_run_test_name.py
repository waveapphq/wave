"""A past run names its Test as the run stored it, the Test deleted since or not (REQ-5.2.1.40)."""

from collections.abc import Iterator
from typing import Any

import pytest

from tests.api.open_canvas_support import Canvas, data_of, say
from tests.api.save_body_support import started_app
from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.regressions import service as regression_service
from wavecore.api.services.suites import service as suite_service
from wavecore.api.services.tests import service as test_service


@pytest.fixture
def canvas() -> Iterator[Canvas]:
    with started_app() as client:
        yield Canvas(client)


def _name(test_id: str) -> str:
    stored = test_service.get_test(test_id)
    assert stored is not None
    return str(stored["name"])


def _past_run(canvas: Canvas, entity_type: str) -> tuple[str, str, str]:
    """A finished run of a Test, alone or in a Suite or Regression: Test, its name, run id."""
    test_id = canvas.test(say("one", "first"), name="Past Run")
    entity_id = test_id
    if entity_type != "test":
        entity_id = suite_service.create_suite({"name": "Past Suite", "tests": [test_id]})["id"]
    if entity_type == "regression":
        entity_id = regression_service.create_regression(
            {"name": "Past Regression", "suites": [entity_id]}
        )["id"]
    body = {"type": entity_type, "id": entity_id, "environment_id": canvas.environment_id}
    started = canvas.client.post("/executions", json=body)
    assert started.status_code == 201, started.text
    execution_id = started.json()["data"]["id"]
    assert canvas.reaches_execution(execution_id, ["passed", "failed"]) == "passed"
    detail = data_of(canvas.client.get(f"/executions/{execution_id}"))
    (row,) = detail["suites"][0]["tests"] if entity_type == "regression" else detail["tests"]
    return test_id, _name(test_id), str(row["run_id"])


def _history(canvas: Canvas, run_id: str) -> dict[str, Any]:
    history: dict[str, Any] = data_of(canvas.client.get(f"/executions/history/{run_id}"))
    return history


@pytest.mark.parametrize("entity_type", ["test", "suite", "regression"])
class TestTheNameOfThePastRun:
    def test_a_test_deleted_since_is_still_named(self, canvas: Canvas, entity_type: str) -> None:
        test_id, name, run_id = _past_run(canvas, entity_type)
        assert canvas.client.delete(f"/tests/{test_id}").status_code == 204

        history = _history(canvas, run_id)

        assert history.get("test_name") == name
        assert history["test_id"] == test_id

    def test_a_test_renamed_since_keeps_the_name_of_its_run(
        self, canvas: Canvas, entity_type: str
    ) -> None:
        test_id, name, run_id = _past_run(canvas, entity_type)
        assert test_service.update_test(test_id, {"name": "Renamed Since"}) is not None
        assert _name(test_id) == "Renamed Since"
        # As a start of WAVE finds it: the name comes from the stored run, not from memory.
        exec_storage._composition_cache.clear()

        history = _history(canvas, run_id)

        assert history.get("test_name") == name
