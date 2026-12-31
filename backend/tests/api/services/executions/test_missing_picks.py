"""A refused start names everything that is gone at once, in ``details.missing`` (REQ-5.2.1.28)."""

from collections.abc import Generator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from wavecore.api.services.environments import service as environment_service
from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.regressions import service as regression_service
from wavecore.api.services.suites import service as suite_service
from wavecore.api.services.suites import version_service as suite_version_service
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.workbench import _common as wb_common

GONE_ID = "99999999-9999-4999-8999-999999999999"

Json = dict[str, Any]


def _log_node(node_id: str) -> Json:
    return {
        "id": node_id,
        "type": "workflowNode",
        "position": {"x": 100, "y": 100},
        "data": {
            "label": node_id,
            "elementType": "log",
            "nodeType": "plugin",
            "version": "1.0.0",
            "config": {"values": {"message": "hello", "level": "INFO"}},
        },
    }


def _flow(*nodes: Json) -> Json:
    edges = [{"id": f"to-{n['id']}", "source": "start-node", "target": n["id"]} for n in nodes]
    return {"nodes": [*nodes], "edges": edges}


def _definition(name: str) -> Json:
    return {
        "name": name,
        "description": "",
        "tags": [],
        "inputs": [],
        "outputs": [],
        "dependencies": {"functions": [], "plugins": []},
        "workflow": _flow(_log_node("inner-log")),
    }


def _function_node() -> Json:
    node = _log_node("fn")
    node["data"] = {
        "label": "fn",
        "elementType": "function",
        "nodeType": "function",
        "version": "1.0.0",
        "functionLifecycle": "local",
        "localDefinition": _definition("body"),
        "config": {"values": {}, "profileBindings": [], "outputBindings": {}},
    }
    return node


@pytest.fixture(autouse=True)
def _log_plugin_and_controls() -> Generator[None, None, None]:
    """The run gate checks the Log Block and the Function Block."""
    from wavecore.controls.registry import _registry, register_all_core_controls
    from wavecore.core.plugin_registry import clear_registry, register_plugin
    from wavecore.plugins.log import LogPlugin

    _registry.clear()
    register_all_core_controls(_registry)
    clear_registry()
    register_plugin(LogPlugin())
    yield
    clear_registry()
    _registry.clear()


@pytest.fixture
def client() -> TestClient:
    from wavecore.api.app import app

    return TestClient(app)


@pytest.fixture
def environment_id() -> str:
    return str(environment_service.create_environment("Picked Environment")["id"])


@pytest.fixture
def gone_environment_id() -> str:
    """An Environment that was picked and then deleted."""
    environment = environment_service.create_environment("Deleted Environment")
    assert environment_service.delete_environment(environment["id"])
    return str(environment["id"])


def _tests(count: int, prefix: str = "Member") -> list[str]:
    return [
        str(
            test_service.create_test({"name": f"{prefix} {n}", "workflow": _flow(_log_node("a"))})[
                "id"
            ]
        )
        for n in range(1, count + 1)
    ]


def _suite(name: str, tests: list[str]) -> str:
    return str(suite_service.create_suite({"name": name, "tests": tests})["id"])


def _regression(suites: list[str]) -> str:
    created = regression_service.create_regression({"name": "Picked Regression", "suites": suites})
    return str(created["id"])


def _start(
    client: TestClient, entity_type: str, entity_id: str, environment_id: str, picks: Any = None
) -> Any:
    body: Json = {"type": entity_type, "id": entity_id, "environment_id": environment_id}
    if picks is not None:
        body["selected_tests"] = picks
    return client.post("/executions", json=body)


def _missing(
    *,
    entity: bool = False,
    environment: bool = False,
    suites: list[Json] | None = None,
    tests: list[Json] | None = None,
) -> Json:
    return {
        "missing": {
            "entity": entity,
            "environment": environment,
            "suites": suites or [],
            "tests": tests or [],
        }
    }


def _gone_test(test_id: str, suite_id: str | None = None, *, deleted: bool = True) -> Json:
    return {"suite_id": suite_id, "test_id": test_id, "deleted": deleted}


def _error(response: Any) -> Json:
    error = response.json()["error"]
    return {
        "status": response.status_code,
        "code": error["code"],
        "message": error["message"],
        "details": error["details"],
    }


def _not_found(message: str, details: Json) -> Json:
    return {"status": 404, "code": "NOT_FOUND", "message": message, "details": details}


def _invalid(message: str, details: Json) -> Json:
    return {"status": 400, "code": "VALIDATION_ERROR", "message": message, "details": details}


@pytest.fixture(autouse=True)
def _nothing_started() -> Generator[None, None, None]:
    """No refused start leaves an execution or a session behind."""
    yield
    assert exec_storage._load_all_executions() == []


class TestASuiteStart:
    """Every picked Test that is gone, with or without the Environment."""

    def test_two_deleted_tests_are_both_named(
        self, client: TestClient, environment_id: str
    ) -> None:
        tests = _tests(3)
        suite_id = _suite("Two Gone", tests)
        for test_id in tests[:2]:
            assert test_service.delete_test(test_id)

        response = _start(client, "suite", suite_id, environment_id, tests)

        assert _error(response) == _invalid(
            f"Test '{tests[0]}' is not part of suite '{suite_id}'",
            _missing(tests=[_gone_test(tests[0]), _gone_test(tests[1])]),
        )

    def test_a_deleted_environment_and_two_deleted_tests_are_all_named(
        self, client: TestClient, gone_environment_id: str
    ) -> None:
        tests = _tests(3)
        suite_id = _suite("All Gone", tests)
        for test_id in tests[:2]:
            assert test_service.delete_test(test_id)

        response = _start(client, "suite", suite_id, gone_environment_id, tests)

        assert _error(response) == _not_found(
            f"Environment with ID '{gone_environment_id}' not found",
            _missing(environment=True, tests=[_gone_test(tests[0]), _gone_test(tests[1])]),
        )

    def test_a_deleted_environment_alone_is_named(
        self, client: TestClient, gone_environment_id: str
    ) -> None:
        tests = _tests(1)

        response = _start(client, "suite", _suite("Env Gone", tests), gone_environment_id, tests)

        assert _error(response) == _not_found(
            f"Environment with ID '{gone_environment_id}' not found", _missing(environment=True)
        )

    def test_the_suites_only_test_is_named_though_the_suite_is_empty_now(
        self, client: TestClient, environment_id: str
    ) -> None:
        (test_id,) = _tests(1)
        suite_id = _suite("Only One", [test_id])
        assert test_service.delete_test(test_id)
        assert suite_service.get_suite(suite_id)["tests"] == []

        response = _start(client, "suite", suite_id, environment_id, [test_id])

        error = _error(response)
        assert error["details"] == _missing(tests=[_gone_test(test_id)])
        assert (error["status"], error["code"]) == (400, "VALIDATION_ERROR")

    def test_a_test_only_taken_out_of_the_suite_is_not_called_deleted(
        self, client: TestClient, environment_id: str
    ) -> None:
        tests = _tests(3)
        suite_id = _suite("One Of Each", tests)
        assert suite_version_service.remove_test_from_suite(suite_id, tests[0])
        assert test_service.delete_test(tests[1])
        assert test_service.get_test(tests[0]) is not None

        response = _start(client, "suite", suite_id, environment_id, tests)

        assert _error(response) == _invalid(
            f"Test '{tests[0]}' is not part of suite '{suite_id}'",
            _missing(tests=[_gone_test(tests[0], deleted=False), _gone_test(tests[1])]),
        )


class TestATestStart:
    """A Test started from the Tests list or by Re-run."""

    def test_a_deleted_environment_is_named(
        self, client: TestClient, gone_environment_id: str
    ) -> None:
        (test_id,) = _tests(1)

        response = _start(client, "test", test_id, gone_environment_id)

        assert _error(response) == _not_found(
            f"Environment with ID '{gone_environment_id}' not found", _missing(environment=True)
        )


class TestARegressionStart:
    """Picked Suites that are gone, and gone Tests under the Suites that stay."""

    def test_a_deleted_suite_is_named_once_and_its_tests_are_not(
        self, client: TestClient, environment_id: str
    ) -> None:
        gone_tests, kept_tests = _tests(2, "Gone"), _tests(1, "Kept")
        gone, kept = _suite("Gone Suite", gone_tests), _suite("Kept Suite", kept_tests)
        regression_id = _regression([gone, kept])
        assert suite_service.delete_suite(gone)
        picks = [{"suite_id": gone, "test_id": test_id} for test_id in gone_tests]
        picks.append({"suite_id": kept, "test_id": kept_tests[0]})

        response = _start(client, "regression", regression_id, environment_id, picks)

        assert _error(response) == _invalid(
            f"Suite '{gone}' is not part of regression '{regression_id}'",
            _missing(suites=[{"suite_id": gone, "deleted": True}]),
        )

    def test_the_regressions_only_suite_is_named_though_the_regression_is_empty_now(
        self, client: TestClient, environment_id: str
    ) -> None:
        (test_id,) = _tests(1)
        suite_id = _suite("Only Suite", [test_id])
        regression_id = _regression([suite_id])
        assert suite_service.delete_suite(suite_id)
        assert regression_service.get_regression(regression_id)["suites"] == []
        picks = [{"suite_id": suite_id, "test_id": test_id}]

        response = _start(client, "regression", regression_id, environment_id, picks)

        error = _error(response)
        assert error["details"] == _missing(suites=[{"suite_id": suite_id, "deleted": True}])
        assert (error["status"], error["code"]) == (400, "VALIDATION_ERROR")

    def test_a_suite_only_taken_out_of_the_regression_is_not_called_deleted(
        self, client: TestClient, environment_id: str
    ) -> None:
        (first,), (second,) = _tests(1, "First"), _tests(1, "Second")
        out, kept = _suite("Out Suite", [first]), _suite("Kept Suite", [second])
        regression_id = _regression([out, kept])
        regression_service.remove_suite_from_regression(regression_id, out)
        assert suite_service.get_suite(out) is not None
        picks = [{"suite_id": out, "test_id": first}, {"suite_id": kept, "test_id": second}]

        response = _start(client, "regression", regression_id, environment_id, picks)

        assert _error(response) == _invalid(
            f"Suite '{out}' is not part of regression '{regression_id}'",
            _missing(suites=[{"suite_id": out, "deleted": False}]),
        )

    def test_a_test_gone_from_two_suites_is_named_under_each(
        self, client: TestClient, environment_id: str
    ) -> None:
        shared, removed, kept = _tests(3)
        one = _suite("Suite One", [shared, kept])
        two = _suite("Suite Two", [shared, removed, kept])
        regression_id = _regression([one, two])
        assert test_service.delete_test(shared)
        assert suite_version_service.remove_test_from_suite(two, removed)
        picks = [
            {"suite_id": one, "test_id": shared},
            {"suite_id": one, "test_id": kept},
            {"suite_id": two, "test_id": shared},
            {"suite_id": two, "test_id": removed},
        ]

        response = _start(client, "regression", regression_id, environment_id, picks)

        assert _error(response) == _invalid(
            f"Test '{shared}' is not part of suite '{one}' in regression '{regression_id}'",
            _missing(
                tests=[
                    _gone_test(shared, one),
                    _gone_test(shared, two),
                    _gone_test(removed, two, deleted=False),
                ]
            ),
        )

    def test_environment_suite_and_test_are_all_named(
        self, client: TestClient, gone_environment_id: str
    ) -> None:
        in_gone, in_kept, stays = _tests(3)
        gone, kept = _suite("Gone Suite", [in_gone]), _suite("Kept Suite", [in_kept, stays])
        regression_id = _regression([gone, kept])
        assert suite_service.delete_suite(gone)
        assert test_service.delete_test(in_kept)
        picks = [{"suite_id": gone, "test_id": in_gone}, {"suite_id": kept, "test_id": in_kept}]

        response = _start(client, "regression", regression_id, gone_environment_id, picks)

        assert _error(response) == _not_found(
            f"Environment with ID '{gone_environment_id}' not found",
            _missing(
                environment=True,
                suites=[{"suite_id": gone, "deleted": True}],
                tests=[_gone_test(in_kept, kept)],
            ),
        )


class TestTheStartedThingItselfGone:
    """A deleted Test, Suite or Regression is the only thing named."""

    @pytest.mark.parametrize("entity_type", ["test", "suite", "regression"])
    def test_the_entity_alone_is_named(
        self, client: TestClient, environment_id: str, entity_type: str
    ) -> None:
        picks = {
            "test": None,
            "suite": [GONE_ID],
            "regression": [{"suite_id": GONE_ID, "test_id": GONE_ID}],
        }[entity_type]

        response = _start(client, entity_type, GONE_ID, environment_id, picks)

        assert _error(response) == _not_found(
            f"{entity_type.capitalize()} with ID '{GONE_ID}' not found", _missing(entity=True)
        )


class TestTheCheckNamesTheSame:
    """POST /executions/check carries the same ``details.missing`` as the start."""

    def test_a_deleted_environment_and_test(
        self, client: TestClient, gone_environment_id: str
    ) -> None:
        tests = _tests(2)
        suite_id = _suite("Checked", tests)
        assert test_service.delete_test(tests[0])
        body = {
            "type": "suite",
            "id": suite_id,
            "environment_id": gone_environment_id,
            "selected_tests": tests,
        }

        response = client.post("/executions/check", json=body)

        assert response.status_code == 404, response.text
        assert _error(response) == _not_found(
            f"Environment with ID '{gone_environment_id}' not found",
            _missing(environment=True, tests=[_gone_test(tests[0])]),
        )


# What each way to start a run from the Workbench adds to the plain Run request.
WORKBENCH_STARTS: dict[str, Json] = {
    "run": {},
    "debug": {
        "breakpoints": [],
        "debugs_run": True,
        "debug_options": {"pause_on_first_block": False, "pause_on_errors": True},
    },
    "run-current": {"single_node_id": "say"},
    "run-from-here": {"start_node_id": "say"},
    "function-run": {"scope_mode": "function", "scoped_function_node_id": "fn"},
}


def _opened_test() -> str:
    workflow = _flow(_log_node("say"), _function_node())
    return str(test_service.create_test({"name": "Opened", "workflow": workflow})["id"])


def _another_run() -> None:
    wb_common._workbench_sessions["live-session-1"] = {
        "session_id": "live-session-1",
        "status": "running",
        "execution_id": None,
    }
    wb_common._user_active_session[wb_common.DEFAULT_USER_ID] = "live-session-1"


class TestAWorkbenchStart:
    """Every start from the Workbench names a deleted Environment or Test."""

    @pytest.mark.parametrize("start", WORKBENCH_STARTS)
    def test_a_deleted_environment_is_named(
        self, client: TestClient, gone_environment_id: str, start: str
    ) -> None:
        body = {
            "test_id": _opened_test(),
            "environment_id": gone_environment_id,
            **WORKBENCH_STARTS[start],
        }

        response = client.post("/workbench/run", json=body)

        assert _error(response) == _not_found(
            f"Environment with ID '{gone_environment_id}' not found", _missing(environment=True)
        )
        assert wb_common._workbench_sessions == {}

    @pytest.mark.parametrize("start", ["run", "function-run"])
    def test_a_deleted_test_is_named_alone(
        self, client: TestClient, environment_id: str, start: str
    ) -> None:
        body = {"test_id": GONE_ID, "environment_id": environment_id, **WORKBENCH_STARTS[start]}

        response = client.post("/workbench/run", json=body)

        assert _error(response) == _not_found(
            f"Test with ID '{GONE_ID}' not found", _missing(entity=True)
        )

    def test_what_is_gone_is_told_before_another_run_in_progress(
        self, client: TestClient, gone_environment_id: str
    ) -> None:
        test_id = _opened_test()
        _another_run()

        response = client.post(
            "/workbench/run", json={"test_id": test_id, "environment_id": gone_environment_id}
        )

        assert _error(response) == _not_found(
            f"Environment with ID '{gone_environment_id}' not found", _missing(environment=True)
        )


class TestAFunctionOpenedOnItsOwn:
    """Its run is refused when it or the Environment was deleted, and nothing runs."""

    @staticmethod
    def _function(client: TestClient) -> str:
        created = client.post("/functions", json=_definition("library_body"))
        assert created.status_code == 201, created.text
        return str(created.json()["data"]["id"])

    def test_a_deleted_environment_refuses_the_run(
        self, client: TestClient, gone_environment_id: str
    ) -> None:
        function_id = self._function(client)

        response = client.post(
            f"/functions/{function_id}/run",
            json={"version": "1.0.0", "environment_id": gone_environment_id},
        )

        assert response.status_code == 404, response.text
        assert _error(response) == _not_found(
            f"Environment with ID '{gone_environment_id}' not found", _missing(environment=True)
        )
        assert wb_common._workbench_sessions == {}
        assert wb_common._active_tasks == {}

    def test_a_deleted_function_is_named_alone(
        self, client: TestClient, environment_id: str, gone_environment_id: str
    ) -> None:
        message = f"Function '{GONE_ID}' not found"
        for picked in (environment_id, gone_environment_id):
            response = client.post(
                f"/functions/{GONE_ID}/run", json={"version": "1.0.0", "environment_id": picked}
            )

            assert _error(response) == _not_found(
                message, {"errors": [{"message": message}], **_missing(entity=True)}
            )
        assert wb_common._workbench_sessions == {}
