"""Whether a started run reads as a Debug run (REQ-3.2.2.3)."""

import uuid
from typing import Any

import pytest

from tests.api.workbench.conftest import make_test_record
from wavecore.api.services.workbench import service as workbench_service
from wavecore.api.services.workbench.service import DebugRunOptions


def _start_test(holder: dict[str, Any], debug: DebugRunOptions | None) -> str:
    test_id = str(uuid.uuid4())
    holder["test"] = make_test_record(test_id)
    started = workbench_service.start_workbench_run(
        test_id=test_id, environment_id=str(uuid.uuid4()), debug=debug
    )
    return str(started["session_id"])


def _start_function(_holder: dict[str, Any], debug: DebugRunOptions | None) -> str:
    started = workbench_service.start_standalone_function_run(
        function_def={"nodes": [], "edges": []},
        function_name="Fn",
        function_id=str(uuid.uuid4()),
        environment_id=str(uuid.uuid4()),
        debug=debug,
    )
    return str(started["session_id"])


def _debugs_run(session_id: str) -> Any:
    session = workbench_service.get_session_for_user()
    assert session is not None
    assert session["session_id"] == session_id
    return session["debugs_run"]


class TestStartWithBreakpoints:
    @pytest.mark.parametrize("debugs_run", [True, False])
    def test_an_empty_breakpoint_list_leaves_it_to_the_flag(
        self, workbench_run_mocks: dict[str, Any], debugs_run: bool
    ) -> None:
        options = DebugRunOptions(breakpoints=[], debugs_run=debugs_run)

        session_id = _start_test(workbench_run_mocks, options)

        assert _debugs_run(session_id) is debugs_run

    def test_a_run_still_debugs_after_its_last_breakpoint_is_removed(
        self, workbench_run_mocks: dict[str, Any]
    ) -> None:
        session_id = _start_test(workbench_run_mocks, DebugRunOptions(breakpoints=["node-log"]))
        assert _debugs_run(session_id) is True

        workbench_service.update_breakpoints(session_id, [])

        session = workbench_service.get_session_for_user()
        assert session is not None
        assert session["breakpoints"] == []
        assert session["debugs_run"] is True


@pytest.mark.parametrize("start", [_start_test, _start_function], ids=["test", "function"])
class TestTestAndFunctionAlike:
    @pytest.mark.parametrize(
        "options",
        [DebugRunOptions(debugs_run=True), DebugRunOptions(breakpoints=["node-log"])],
        ids=["flag", "breakpoint"],
    )
    def test_the_flag_or_a_breakpoint_makes_a_debug_run(
        self, workbench_run_mocks: dict[str, Any], start: Any, options: DebugRunOptions
    ) -> None:
        assert _debugs_run(start(workbench_run_mocks, options)) is True

    def test_a_start_with_neither_is_a_plain_run(
        self, workbench_run_mocks: dict[str, Any], start: Any
    ) -> None:
        assert _debugs_run(start(workbench_run_mocks, None)) is False
