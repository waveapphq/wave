"""A Current value set before the run on a Function's own variable follows its declaration.

The same rule as a Test variable (REQ-3.1.3.5, REQ-3.2.1.6): a value staged on a local or an
output declared secret stays secret in every run output, whatever the request says; a value of
another type than declared, or a value marked both Expression and Template, is refused before
the run starts, as a Current edit is. The server log hides a secret value the request sends
with no flag, also when the run is refused (REQ-6.4.1).
"""

from __future__ import annotations

import logging
import re
import uuid
from collections.abc import Generator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.error_reply_support import assert_internal_error
from tests.api.request_log_support import HIDDEN, everything_logged, request_bodies
from tests.api.test_workbench_run_current import (  # noqa: F401
    _RUN_SCOPE,
    _create_test_on_disk,
    _drain,
    _finished,
    _fn_def_with_nodes,
    _local_fn_node_with_def,
    _log_messages,
    _log_node,
    _register_plugins_and_clear_sessions,
    _run,
    _seed,
    _seed_environment,
    _session,
    _session_status,
)


@pytest.fixture
def client() -> Generator[TestClient, None, None]:
    """Context-managed client so the background run task finishes on the loop."""
    from wavecore.api.app import app

    with TestClient(app) as test_client:
        yield test_client


MODES = [pytest.param(_RUN_SCOPE, id="run-scope"), pytest.param({}, id="whole-test")]


def _secret_fn_node(kind: str) -> dict[str, Any]:
    """Test-canvas instance ``fn-1`` declaring ``token`` secret as a local or an output."""
    definition = _fn_def_with_nodes(
        "keeps", [_log_node("keeps-log", "f'token={token}'")], "keeps-log"
    )
    declared = {"name": "token", "type": "string", "secret": True}
    if kind == "local":
        definition["variables"] = [{**declared, "value": "initial-token"}]
    else:
        definition["outputs"] = [{**declared, "default": "initial-token"}]
    return _local_fn_node_with_def("fn-1", definition)


def _typed_fn_node() -> dict[str, Any]:
    """Test-canvas instance ``fn-1`` with one integer local ``n``."""
    definition = _fn_def_with_nodes("typed", [_log_node("typed-log", "f'n={n}'")], "typed-log")
    definition["variables"] = [{"name": "n", "type": "integer", "value": 1}]
    return _local_fn_node_with_def("fn-1", definition)


class TestAStagedSecretStaysSecret:
    @pytest.mark.parametrize("mode", MODES)
    @pytest.mark.parametrize("kind", ["local", "output"])
    def test_a_staged_value_of_a_secret_declaration_is_masked(
        self, client: TestClient, mode: dict[str, Any], kind: str
    ) -> None:
        canary = f"staged-canary-{kind}"
        node = _secret_fn_node(kind)
        test_id = _create_test_on_disk(client, nodes=[node])
        env_id = _seed_environment()

        session_id = _finished(
            client,
            _run(
                client,
                test_id,
                env_id,
                node,
                **mode,
                function_variables=[
                    _seed(["fn-1"], {"token": {"type": "string", "value": canary}})
                ],
            ),
        )

        assert _session_status(session_id) == "passed", _session(session_id).get("error")
        messages = _log_messages(session_id)
        assert "token=********" in messages, messages
        assert not any(canary in message for message in messages), messages
        assert canary in _session(session_id)["secret_registry"].scan_values()


class TestAStagedValueIsRefusedBeforeTheRun:
    @pytest.mark.parametrize("mode", MODES)
    @pytest.mark.parametrize(
        ("staged", "message"),
        [
            pytest.param(
                {"type": "string", "value": "x"},
                r"^Type mismatch for variable 'n': expected 'integer', got 'string'$",
                id="another-type",
            ),
            pytest.param(
                {"type": "integer", "value": "1", "isExpression": True, "isTemplate": True},
                r"^is_expression and is_template are mutually exclusive$",
                id="both-kinds",
            ),
        ],
    )
    def test_the_run_never_starts(
        self, client: TestClient, mode: dict[str, Any], staged: dict[str, Any], message: str
    ) -> None:
        from wavecore.api.services.workbench._common import _workbench_sessions

        node = _typed_fn_node()
        test_id = _create_test_on_disk(client, nodes=[node])
        env_id = _seed_environment()

        resp = _run(
            client,
            test_id,
            env_id,
            node,
            **mode,
            function_variables=[_seed(["fn-1"], {"n": staged})],
        )

        assert resp.status_code == 400, resp.text
        assert re.match(message, resp.json()["error"]["message"]), resp.text
        assert _workbench_sessions == {}


_FAULT_TEXT = "engine detail /srv/wave/data/tests/declared.yaml"


def _faulty_read(*_args: Any, **_kwargs: Any) -> Any:
    raise ValueError(_FAULT_TEXT)


class TestAFaultWhileAValueIsReadIsNotABadRequest:
    """A fault inside the value reader answers the generic 500, never its own text."""

    @pytest.mark.parametrize("mode", MODES)
    def test_a_fault_reading_a_staged_value_answers_500(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch, mode: dict[str, Any]
    ) -> None:
        from wavecore.api.services.workbench import service as workbench_service
        from wavecore.api.services.workbench._common import _workbench_sessions

        node = _typed_fn_node()
        test_id = _create_test_on_disk(client, nodes=[node])
        env_id = _seed_environment()
        monkeypatch.setattr(workbench_service, "declared_start", _faulty_read)

        resp = _run(
            client,
            test_id,
            env_id,
            node,
            **mode,
            function_variables=[_seed(["fn-1"], {"n": {"type": "integer", "value": 2}})],
        )

        assert_internal_error(resp, _FAULT_TEXT)
        assert _workbench_sessions == {}

    def test_a_fault_reading_a_test_variable_answers_500(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from wavecore.api.services.workbench import service as workbench_service
        from wavecore.api.services.workbench._common import _workbench_sessions

        node = _typed_fn_node()
        test_id = _create_test_on_disk(
            client, nodes=[node], variables={"count": {"type": "integer", "value": 1}}
        )
        env_id = _seed_environment()
        monkeypatch.setattr(workbench_service, "declared_start", _faulty_read)

        resp = _run(client, test_id, env_id, node)

        assert_internal_error(resp, _FAULT_TEXT)
        assert _workbench_sessions == {}

    def test_a_fault_loading_a_function_on_the_path_answers_500(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from wavecore.api.services.workbench import functions as workbench_functions
        from wavecore.api.services.workbench._common import _workbench_sessions

        node = _typed_fn_node()
        test_id = _create_test_on_disk(client, nodes=[node])
        env_id = _seed_environment()

        def _faulty_load(*_args: Any, **_kwargs: Any) -> Any:
            raise RuntimeError(_FAULT_TEXT)

        monkeypatch.setattr(workbench_functions, "_load_function_definition", _faulty_load)

        resp = _run(
            client, test_id, env_id, node, function_path=["fn-1"], single_node_id="typed-log"
        )

        assert_internal_error(resp, _FAULT_TEXT)
        assert _workbench_sessions == {}


_SENT_SECRET = "Sw0rdfish-61"


def _login_fn_node() -> dict[str, Any]:
    """Test-canvas instance ``fn-1`` with a secret local ``db_login`` and a plain ``region``."""
    definition = _fn_def_with_nodes("login", [_log_node("login-log", "'signed in'")], "login-log")
    definition["variables"] = [
        {"name": "db_login", "type": "string", "value": "initial", "secret": True},
        {"name": "region", "type": "string", "value": "initial"},
    ]
    return _local_fn_node_with_def("fn-1", definition)


class TestTheServerLogHidesASecretSentWithNoFlag:
    """Only the declaration says the value is a secret; the request does not."""

    STAGED = {
        "db_login": {"type": "string", "value": _SENT_SECRET},
        "region": {"type": "string", "value": "eu-west"},
    }
    LOGGED = {
        "db_login": {"type": "string", "value": HIDDEN},
        "region": {"type": "string", "value": "eu-west"},
    }

    @pytest.mark.parametrize("mode", MODES)
    def test_a_staged_value_of_a_run_that_starts(
        self, client: TestClient, wavecore_log: list[logging.LogRecord], mode: dict[str, Any]
    ) -> None:
        node = _login_fn_node()
        test_id = _create_test_on_disk(client, nodes=[node])
        env_id = _seed_environment()
        staged = [_seed(["fn-1"], self.STAGED)]

        session_id = _finished(
            client, _run(client, test_id, env_id, node, **mode, function_variables=staged)
        )

        assert _session_status(session_id) == "passed", _session(session_id).get("error")
        logged = request_bodies(wavecore_log)[-1]
        assert logged["function_variables"] == [_seed(["fn-1"], self.LOGGED)]
        assert _SENT_SECRET not in everything_logged(wavecore_log)

    def test_a_staged_value_of_a_run_refused_by_validation(
        self, client: TestClient, wavecore_log: list[logging.LogRecord]
    ) -> None:
        node = _login_fn_node()
        test_id = _create_test_on_disk(client, nodes=[node])
        env_id = _seed_environment()
        invalid = _log_node("no-message", "''")
        invalid["data"]["config"]["values"] = {}

        response = client.post(
            "/workbench/run",
            json={
                "test_id": test_id,
                "environment_id": env_id,
                "workflow": {
                    "nodes": [node, invalid],
                    "edges": [
                        {"source": "start-node", "target": "fn-1"},
                        {"source": "fn-1", "target": "no-message"},
                    ],
                },
                "function_variables": [_seed(["fn-1"], self.STAGED)],
            },
        )

        assert response.status_code == 400, response.text
        logged = request_bodies(wavecore_log)[-1]
        assert logged["function_variables"] == [_seed(["fn-1"], self.LOGGED)]
        assert _SENT_SECRET not in everything_logged(wavecore_log)

    def test_a_raw_override_of_a_secret_test_variable(
        self, client: TestClient, wavecore_log: list[logging.LogRecord]
    ) -> None:
        test_id = _create_test_on_disk(
            client,
            nodes=[_log_node("greet", "'signed in'")],
            variables={
                "db_login": {"type": "string", "value": "initial", "secret": True},
                "region": {"type": "string", "value": "initial"},
            },
        )

        response = client.post(
            "/executions",
            json={
                "type": "test",
                "id": test_id,
                "environment_id": _seed_environment(),
                "variables": {"db_login": _SENT_SECRET, "region": "eu-west"},
            },
        )

        assert response.status_code == 201, response.text
        _drain(client, response.json()["data"]["id"])
        logged = request_bodies(wavecore_log)[-1]
        assert logged["variables"] == {"db_login": HIDDEN, "region": "eu-west"}
        assert _SENT_SECRET not in everything_logged(wavecore_log)


@pytest.fixture
def _run_in_progress() -> None:
    """Another Workbench run of the same person that has not ended."""
    from wavecore.api.services.workbench import _common as wb_common

    wb_common._workbench_sessions["live-session-1"] = {
        "session_id": "live-session-1",
        "status": "running",
        "execution_id": None,
    }
    wb_common._user_active_session[wb_common.DEFAULT_USER_ID] = "live-session-1"


def _login_library_function() -> str:
    """A published Function with a secret local ``db_login`` and a plain ``region``."""
    from wavecore.api.services.functions._storage import save_new_version

    function_id = str(uuid.uuid4())
    definition = _login_fn_node()["data"]["localDefinition"]
    fields = ("inputs", "outputs", "variables", "dependencies", "workflow")
    save_new_version(
        function_id,
        "1.0.0",
        {field: definition[field] for field in fields if field in definition},
        {
            "description": "",
            "tags": [],
            "changelog": "seed",
            "details": "",
            "published_at": "2026-01-01T00:00:00Z",
            "published_by": "wave",
        },
        name="login",
    )
    return function_id


class TestTheServerLogOfARefusedFunctionRun:
    """A Function run that never starts hides the staged secret as a Test run does."""

    STAGED = TestTheServerLogHidesASecretSentWithNoFlag.STAGED
    LOGGED = TestTheServerLogHidesASecretSentWithNoFlag.LOGGED

    def test_a_run_refused_while_another_is_in_progress(
        self, client: TestClient, wavecore_log: list[logging.LogRecord], _run_in_progress: None
    ) -> None:
        node = _login_fn_node()
        test_id = _create_test_on_disk(client, nodes=[node])
        env_id = _seed_environment()
        staged = [_seed(["fn-1"], self.STAGED)]

        response = _run(client, test_id, env_id, node, **_RUN_SCOPE, function_variables=staged)

        assert response.status_code == 409, response.text
        logged = request_bodies(wavecore_log)[-1]
        assert logged["function_variables"] == [_seed(["fn-1"], self.LOGGED)]
        assert _SENT_SECRET not in everything_logged(wavecore_log)

    @pytest.mark.parametrize("missing", ["test_id", "environment_id"])
    def test_a_run_whose_test_or_environment_is_gone(
        self, client: TestClient, wavecore_log: list[logging.LogRecord], missing: str
    ) -> None:
        node = _login_fn_node()
        ids = {
            "test_id": _create_test_on_disk(client, nodes=[node]),
            "environment_id": _seed_environment(),
            missing: str(uuid.uuid4()),
        }
        staged = [_seed(["fn-1"], self.STAGED)]

        response = _run(
            client,
            ids["test_id"],
            ids["environment_id"],
            node,
            **_RUN_SCOPE,
            function_variables=staged,
        )

        assert response.status_code == 404, response.text
        logged = request_bodies(wavecore_log)[-1]
        assert logged["function_variables"] == [_seed(["fn-1"], self.LOGGED)]
        assert _SENT_SECRET not in everything_logged(wavecore_log)

    def test_a_function_run_from_its_own_page(
        self, client: TestClient, wavecore_log: list[logging.LogRecord], _run_in_progress: None
    ) -> None:
        function_id = _login_library_function()

        response = client.post(
            f"/functions/{function_id}/run",
            json={
                "environment_id": _seed_environment(),
                "version": "1.0.0",
                "variables": self.STAGED,
            },
        )

        assert response.status_code == 409, response.text
        assert request_bodies(wavecore_log)[-1]["variables"] == self.LOGGED
        assert _SENT_SECRET not in everything_logged(wavecore_log)

    def test_a_draft_run_from_its_own_page_refused_by_validation(
        self, client: TestClient, wavecore_log: list[logging.LogRecord]
    ) -> None:
        function_id = _login_library_function()
        invalid = _log_node("login-log", "''")
        invalid["data"]["config"]["values"] = {}
        definition = _login_fn_node()["data"]["localDefinition"]
        definition["workflow"]["nodes"] = [
            invalid if node["id"] == "login-log" else node
            for node in definition["workflow"]["nodes"]
        ]
        fields = ("inputs", "outputs", "variables", "workflow")

        response = client.post(
            f"/functions/{function_id}/run",
            json={
                "environment_id": _seed_environment(),
                "version": "1.0.0",
                "draft": {field: definition[field] for field in fields if field in definition},
                "variables": self.STAGED,
            },
        )

        assert response.status_code == 422, response.text
        assert response.json()["error"]["message"] == "Function draft has 1 validation error(s)"
        assert request_bodies(wavecore_log)[-1]["variables"] == self.LOGGED
        assert _SENT_SECRET not in everything_logged(wavecore_log)
