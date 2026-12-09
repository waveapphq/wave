"""Every variable save checks expression syntax; reads mark a secret read (REQ-5.2.4.7)."""

import uuid
from collections.abc import Callable, Iterator
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient

from tests.api.error_reply_support import assert_error_reply
from tests.api.save_body_support import make_test, started_app
from wavecore.api.services import variable_service

BAD = {"type": "integer", "value": "a +", "isExpression": True}
REFUSED = "Variable 'bad': Expression is not valid: Invalid Python syntax: invalid syntax"

SECRET = {"type": "string", "value": "hunter2", "secret": True}
READS_SECRET = {"type": "string", "value": "pw + '!'", "isExpression": True}
PLAIN_EXPRESSION = {"type": "integer", "value": "1 + 1", "isExpression": True}
SECRET_READERS = {"pw": SECRET, "reads_pw": READS_SECRET, "plain": PLAIN_EXPRESSION}


@pytest.fixture
def client() -> Iterator[TestClient]:
    variable_service._variable_storage.clear()
    variable_service._system_cache_loaded = False
    with started_app() as started:
        yield started
    variable_service._variable_storage.clear()
    variable_service._system_cache_loaded = False


def _unique(name: str) -> str:
    return f"{name} {uuid.uuid4().hex[:6]}"


def _ok(response: Any, status: int = 200) -> Any:
    assert response.status_code == status, response.text
    return response.json()["data"]


def _new_test(client: TestClient) -> str:
    return str(_ok(client.post("/tests", json=make_test("expr-save", [])), 201)["id"])


def _new_suite(client: TestClient, variables: dict[str, Any] | None = None) -> str:
    body: dict[str, Any] = {"name": _unique("Expr Suite")}
    if variables is not None:
        body["variables"] = variables
    return str(_ok(client.post("/suites", json=body), 201)["id"])


def _new_regression(client: TestClient, variables: dict[str, Any] | None = None) -> str:
    body: dict[str, Any] = {"name": _unique("Expr Regression")}
    if variables is not None:
        body["variables"] = variables
    return str(_ok(client.post("/regressions", json=body), 201)["id"])


def _yaml_file(variables: dict[str, Any]) -> dict[str, tuple[str, str, str]]:
    return {"file": ("vars.yaml", yaml.dump({"variables": variables}), "application/x-yaml")}


Save = Callable[[TestClient, dict[str, Any]], Any]


def _system_post(client: TestClient, variables: dict[str, Any]) -> Any:
    return client.post("/variables/system", json={"variables": variables})


def _entity_post(client: TestClient, variables: dict[str, Any]) -> Any:
    return client.post(f"/variables/test/{uuid.uuid4()}", json={"variables": variables})


def _entity_patch(client: TestClient, variables: dict[str, Any]) -> Any:
    entity_id = str(uuid.uuid4())
    seeded = {"ok": {"type": "integer", "value": 1}}
    _ok(client.post(f"/variables/test/{entity_id}", json={"variables": seeded}))
    return client.patch(f"/variables/test/{entity_id}", json={"variables": variables})


def _system_import(client: TestClient, variables: dict[str, Any]) -> Any:
    return client.post("/variables/system/import", files=_yaml_file(variables))


def _test_variables_patch(client: TestClient, variables: dict[str, Any]) -> Any:
    return client.patch(f"/tests/{_new_test(client)}/variables", json={"variables": variables})


def _suite_create(client: TestClient, variables: dict[str, Any]) -> Any:
    return client.post("/suites", json={"name": _unique("Expr Suite"), "variables": variables})


def _suite_update(client: TestClient, variables: dict[str, Any]) -> Any:
    return client.put(f"/suites/{_new_suite(client)}", json={"variables": variables})


def _suite_variables_put(client: TestClient, variables: dict[str, Any]) -> Any:
    return client.put(f"/suites/{_new_suite(client)}/variables", json=variables)


def _regression_create(client: TestClient, variables: dict[str, Any]) -> Any:
    return client.post(
        "/regressions", json={"name": _unique("Expr Regression"), "variables": variables}
    )


def _regression_update(client: TestClient, variables: dict[str, Any]) -> Any:
    return client.put(f"/regressions/{_new_regression(client)}", json={"variables": variables})


SAVE_PATHS = [
    pytest.param(_system_post, id="POST /variables/system"),
    pytest.param(_entity_post, id="POST /variables/{scope}/{entity_id}"),
    pytest.param(_entity_patch, id="PATCH /variables/{scope}/{entity_id}"),
    pytest.param(_system_import, id="POST /variables/system/import"),
    pytest.param(_test_variables_patch, id="PATCH /tests/{id}/variables"),
    pytest.param(_suite_create, id="POST /suites"),
    pytest.param(_suite_update, id="PUT /suites/{id}"),
    pytest.param(_suite_variables_put, id="PUT /suites/{id}/variables"),
    pytest.param(_regression_create, id="POST /regressions"),
    pytest.param(_regression_update, id="PUT /regressions/{id}"),
]


class TestEverySavePathRefusesAMalformedExpression:
    @pytest.mark.parametrize("save", SAVE_PATHS)
    def test_a_malformed_expression_is_refused_with_its_syntax_message(
        self, client: TestClient, save: Save
    ) -> None:
        good = save(client, {"good": {"type": "integer", "value": "1 + 1", "isExpression": True}})
        assert good.status_code in (200, 201), good.text

        response = save(client, {"bad": BAD})

        assert_error_reply(response, 400, "VALIDATION_ERROR", REFUSED)

    def test_a_refused_system_save_keeps_the_stored_variables(self, client: TestClient) -> None:
        _ok(_system_post(client, {"kept": {"type": "integer", "value": 1}}))

        response = _system_post(client, {"kept": {"type": "integer", "value": 1}, "bad": BAD})

        assert_error_reply(response, 400, "VALIDATION_ERROR", REFUSED)
        assert set(_ok(client.get("/variables/system"))["variables"]) == {"kept"}

    def test_import_validation_lists_the_malformed_expression_as_an_error(
        self, client: TestClient
    ) -> None:
        good = client.post(
            "/variables/system/import/validate",
            files=_yaml_file({"good": {"type": "integer", "value": "1 + 1", "isExpression": True}}),
        )
        assert _ok(good)["items"][0]["status"] == "ok"

        data = _ok(client.post("/variables/system/import/validate", files=_yaml_file({"bad": BAD})))

        item = data["items"][0]
        assert item["name"] == "bad"
        assert item["status"] == "fatal"
        messages = [error["message"] for error in item["fatal_errors"]]
        assert any(
            "Expression is not valid: Invalid Python syntax: invalid syntax" in message
            for message in messages
        ), messages
        assert data["blocked"] == 1


def _marked(variables: dict[str, Any]) -> None:
    assert variables["reads_pw"]["contains_secret"] is True
    assert variables["reads_pw"].get("secret") is not True
    assert variables["plain"].get("contains_secret") is not True
    assert variables["pw"]["value"] == "********"


class TestReadsMarkAnExpressionThatReadsASecret:
    def test_the_system_read_marks_it(self, client: TestClient) -> None:
        saved = _system_post(client, SECRET_READERS)
        assert saved.status_code == 200, saved.text

        _marked(_ok(client.get("/variables/system"))["variables"])

    def test_an_entity_scope_read_marks_it(self, client: TestClient) -> None:
        entity_id = str(uuid.uuid4())
        _ok(client.post(f"/variables/suite/{entity_id}", json={"variables": SECRET_READERS}))

        _marked(_ok(client.get(f"/variables/suite/{entity_id}"))["variables"])

    def test_the_suite_reads_mark_it(self, client: TestClient) -> None:
        suite_id = _new_suite(client, SECRET_READERS)

        _marked(_ok(client.get(f"/suites/{suite_id}"))["variables"])
        _marked(_ok(client.get(f"/suites/{suite_id}/variables")))

    def test_the_regression_read_marks_it(self, client: TestClient) -> None:
        regression_id = _new_regression(client, SECRET_READERS)

        _marked(_ok(client.get(f"/regressions/{regression_id}"))["variables"])
