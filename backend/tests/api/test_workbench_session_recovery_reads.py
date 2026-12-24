"""Session recovery reads: the variable scopes and each variable's given mark (REQ-3.2.1.6)."""

from __future__ import annotations

import uuid
from collections.abc import Generator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.open_canvas_support import Canvas, data_of, say
from tests.api.save_body_support import started_app
from wavecore.api.services.workbench import _common as _wb_common
from wavecore.api.services.workbench import service as workbench_service
from wavecore.api.services.workbench._common import DEFAULT_USER_ID
from wavecore.api.services.workbench.lazy_variables import LazyVariables

ALL_STATUSES = ["running", "paused", "passed", "failed", "stopped", "skipped"]
STOPPED_STATUSES = ["paused", "passed", "failed", "stopped", "skipped"]


@pytest.fixture(autouse=True)
def _clean_sessions() -> Generator[None, None, None]:
    _wb_common._clear_sessions_sync()
    yield
    _wb_common._clear_sessions_sync()


@pytest.fixture
def client() -> TestClient:
    from wavecore.api.app import app

    return TestClient(app)


def _seed_session(
    *,
    status: str = "paused",
    variables: LazyVariables | None = None,
    seeds: dict[str, Any] | None = None,
    variable_types: dict[str, str] | None = None,
    secret_names: list[str] | None = None,
    function_scopes: dict[tuple[str, ...], LazyVariables] | None = None,
) -> str:
    """A session in the store, the user's active one."""
    session_id = str(uuid.uuid4())
    session: dict[str, Any] = {
        "session_id": session_id,
        "status": status,
        "test_id": "test-1",
        "user_id": DEFAULT_USER_ID,
        "block_states": {},
        "variables": variables if variables is not None else LazyVariables(),
        "variable_seeds": dict(seeds or {}),
        "variable_types": dict(variable_types or {}),
        "secret_variable_names": list(secret_names or []),
    }
    if function_scopes is not None:
        session["function_scopes"] = function_scopes
        session["function_scope_types"] = {path: {} for path in function_scopes}
    _wb_common._workbench_sessions[session_id] = session
    _wb_common._user_active_session[DEFAULT_USER_ID] = session_id
    return session_id


def _scoped_stores() -> dict[tuple[str, ...], LazyVariables]:
    outer = LazyVariables()
    outer["x"] = 10
    inner = LazyVariables()
    inner["x"] = 20
    return {("fn-1",): outer, ("fn-1", "fn-2"): inner}


def _read(session_id: str, **kwargs: Any) -> dict[str, Any]:
    variables: dict[str, Any] = workbench_service.get_session_variables(session_id, **kwargs)[
        "variables"
    ]
    return variables


class TestSessionReadListsVariableScopes:
    @pytest.mark.parametrize("status", ALL_STATUSES)
    def test_the_session_read_lists_the_test_scope_and_each_function_instance(
        self, status: str
    ) -> None:
        _seed_session(status=status, function_scopes=_scoped_stores())
        session = workbench_service.get_session_for_user()
        assert session is not None
        assert session["status"] == status

        scopes = session["variable_scopes"]

        assert len(scopes) == 3
        assert set(scopes) == {None, "fn-1", "fn-1,fn-2"}

    def test_a_session_with_no_function_instance_lists_only_the_test_scope(self) -> None:
        _seed_session()

        session = workbench_service.get_session_for_user()

        assert session is not None
        assert session["variable_scopes"] == [None]

    def test_each_listed_path_reads_through_the_function_path_query(
        self, client: TestClient
    ) -> None:
        session_id = _seed_session(status="stopped", function_scopes=_scoped_stores())

        response = client.get("/workbench/session")

        assert response.status_code == 200, response.text
        scopes = response.json()["data"]["variable_scopes"]
        assert set(scopes) == {None, "fn-1", "fn-1,fn-2"}
        nested = client.get(
            f"/workbench/{session_id}/variables", params={"function_path": "fn-1,fn-2"}
        )
        assert nested.status_code == 200, nested.text
        assert nested.json()["data"]["variables"]["x"]["value"] == 20


class TestVariablesReadGivesGivenAndCurrentEdit:
    @pytest.mark.parametrize("status", ALL_STATUSES)
    def test_a_value_the_run_wrote_is_given_and_a_definition_seed_is_not(self, status: str) -> None:
        variables = LazyVariables({"seeded": 1, "written": 0})
        variables["written"] = 5
        session_id = _seed_session(
            status=status, variables=variables, seeds={"seeded": 1, "written": 0}
        )
        assert dict(variables) == {"seeded": 1, "written": 5}

        read = _read(session_id)

        assert read["seeded"]["given"] is False
        assert read["seeded"]["currentEdit"] is None
        assert read["written"] == {
            "value": 5,
            "type": "integer",
            "given": True,
            "currentEdit": None,
        }

    def test_a_value_carried_from_the_session_and_not_a_seed_is_given(self) -> None:
        variables = LazyVariables({"carried": 7, "seeded": 1})
        session_id = _seed_session(variables=variables, seeds={"seeded": 1})

        read = _read(session_id)

        assert read["carried"]["given"] is True
        assert read["seeded"]["given"] is False

    def test_an_expression_the_run_evaluated_is_given(self) -> None:
        variables = LazyVariables({"base": 1}, expr_map={"derived": ("base + 1", "integer")})
        session_id = _seed_session(variables=variables, seeds={"base": 1})
        assert variables["derived"] == 2

        read = _read(session_id)

        assert read["derived"] == {
            "value": 2,
            "type": "integer",
            "given": True,
            "currentEdit": None,
        }

    @pytest.mark.parametrize("status", STOPPED_STATUSES)
    def test_a_current_literal_edit_is_given_with_no_pending_edit(self, status: str) -> None:
        session_id = _seed_session(
            status=status,
            variables=LazyVariables({"count": 1}),
            seeds={"count": 1},
            variable_types={"count": "integer"},
        )
        workbench_service.set_variable_override(
            session_id, "count", value=9, value_given=True, declared_type="integer"
        )

        read = _read(session_id)

        assert read["count"] == {
            "value": 9,
            "type": "integer",
            "given": True,
            "currentEdit": None,
        }

    @pytest.mark.parametrize("status", STOPPED_STATUSES)
    def test_a_current_expression_edit_not_yet_evaluated_reads_its_source(
        self, status: str
    ) -> None:
        session_id = _seed_session(
            status=status,
            variables=LazyVariables({"count": 1, "total": 0}),
            seeds={"count": 1, "total": 0},
            variable_types={"count": "integer", "total": "integer"},
        )
        reply = workbench_service.set_variable_override(
            session_id, "total", expression="count * 2", declared_type="integer"
        )
        assert reply == {"name": "total", "value": None, "pending": True}

        read = _read(session_id)

        assert read["total"]["given"] is True
        assert read["total"]["currentEdit"] == {"kind": "expression", "source": "count * 2"}
        assert read["count"]["currentEdit"] is None

    def test_a_current_template_edit_not_yet_evaluated_reads_its_source(self) -> None:
        session_id = _seed_session(
            variables=LazyVariables({"name": "wave", "greeting": "hi"}),
            seeds={"name": "wave", "greeting": "hi"},
            variable_types={"name": "string", "greeting": "string"},
        )
        workbench_service.set_variable_override(
            session_id, "greeting", template="Hello {{ name }}", declared_type="string"
        )

        read = _read(session_id)

        assert read["greeting"]["given"] is True
        assert read["greeting"]["currentEdit"] == {
            "kind": "template",
            "source": "Hello {{ name }}",
        }

    def test_a_current_expression_edit_once_evaluated_has_no_pending_edit(self) -> None:
        variables = LazyVariables({"count": 1, "total": 0})
        session_id = _seed_session(
            variables=variables,
            seeds={"count": 1, "total": 0},
            variable_types={"count": "integer", "total": "integer"},
        )
        workbench_service.set_variable_override(
            session_id, "total", expression="count * 2", declared_type="integer"
        )
        assert variables["total"] == 2

        read = _read(session_id)

        assert read["total"] == {
            "value": 2,
            "type": "integer",
            "given": True,
            "currentEdit": None,
        }

    def test_a_secret_the_session_gave_stays_masked(self) -> None:
        variables = LazyVariables({"token": "seed-token"})
        variables["token"] = "run-token-value"
        session_id = _seed_session(
            status="stopped",
            variables=variables,
            seeds={"token": "seed-token"},
            secret_names=["token"],
        )

        read = _read(session_id)

        assert read["token"] == {
            "value": "********",
            "type": "string",
            "given": True,
            "currentEdit": None,
        }

    def test_a_function_scope_value_the_run_wrote_is_given(self) -> None:
        session_id = _seed_session(status="passed", function_scopes=_scoped_stores())

        read = _read(session_id, function_path=("fn-1",))

        assert read["x"] == {"value": 10, "type": "integer", "given": True, "currentEdit": None}

    def test_the_endpoint_sends_given_and_current_edit(self, client: TestClient) -> None:
        session_id = _seed_session(
            status="paused",
            variables=LazyVariables({"count": 1, "total": 0}),
            seeds={"count": 1, "total": 0},
            variable_types={"count": "integer", "total": "integer"},
        )
        workbench_service.set_variable_override(
            session_id, "total", expression="count * 2", declared_type="integer"
        )

        response = client.get(f"/workbench/{session_id}/variables")

        assert response.status_code == 200, response.text
        read = response.json()["data"]["variables"]
        assert read["count"] == {"value": 1, "type": "integer", "given": False, "currentEdit": None}
        assert read["total"]["given"] is True
        assert read["total"]["currentEdit"] == {"kind": "expression", "source": "count * 2"}


PAUSE_ON_ERRORS = {"debug_options": {"pause_on_first_block": False, "pause_on_errors": True}}


class TestSessionReadTellsADebugRun:
    @pytest.fixture
    def canvas(self) -> Generator[Canvas, None, None]:
        with started_app() as started:
            yield Canvas(started)

    @pytest.mark.parametrize(
        ("body", "debugs_run"),
        [
            pytest.param({"debugs_run": True}, True, id="debug"),
            pytest.param({"debugs_run": True, "single_node_id": "one"}, True, id="debug-current"),
            pytest.param({"debugs_run": True, "start_node_id": "one"}, True, id="debug-from-here"),
            pytest.param({"breakpoints": ["not-reached"]}, True, id="breakpoints"),
            pytest.param({}, False, id="run"),
            pytest.param(PAUSE_ON_ERRORS, False, id="run-pause-on-errors"),
            pytest.param({"breakpoints": [], "single_node_id": "one"}, False, id="run-current"),
            pytest.param(
                {"breakpoints": [], "start_node_id": "one", **PAUSE_ON_ERRORS},
                False,
                id="run-from-here",
            ),
        ],
    )
    def test_the_session_read_tells_a_debug_run_from_a_run(
        self, canvas: Canvas, body: dict[str, Any], debugs_run: bool
    ) -> None:
        session_id = canvas.run(canvas.test(say("one", "hello")), **body)

        session = data_of(canvas.client.get("/workbench/session"))

        assert session["session_id"] == session_id
        assert session["status"] == "passed"
        assert session["debugs_run"] is debugs_run
