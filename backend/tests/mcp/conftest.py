"""Shared fixtures for the MCP server tests."""

import contextlib
from collections.abc import Generator
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest

from tests import log_streaming_support

# ---------------------------------------------------------------------------
# Runtime-state isolation
# ---------------------------------------------------------------------------


def _reset_mcp_runtime_state() -> None:
    with contextlib.suppress(ImportError):
        from wavecore.mcp import state as mcp_state

        mcp_state.set_until_restart(False)
        mcp_state.set_last_error(None)
        mcp_state.clear_sessions()
        mcp_state.clear_activity()
    # A run-borrowed ownership slot only releases on the run's terminal; with the
    # engine mocked inert that terminal never fires, so the slot must be reset here.
    from wavecore.api.services.workbench import ownership

    ownership.clear()


@pytest.fixture(autouse=True)
def reset_mcp_runtime() -> Generator[None, None, None]:
    """Reset the in-memory MCP runtime state (flag, sessions, activity, error)."""
    _reset_mcp_runtime_state()
    yield
    _reset_mcp_runtime_state()


# ---------------------------------------------------------------------------
# Registry seeding (mirrors app.py startup registration)
# ---------------------------------------------------------------------------


@pytest.fixture
def seed_registries() -> Generator[None, None, None]:
    """Register all 15 core controls and all 39 plugins like app startup does."""
    from wavecore.controls.registry import _registry, register_all_core_controls
    from wavecore.core.plugin_registry import clear_registry, register_plugin
    from wavecore.plugins import (
        CSVParserPlugin,
        ExcelParserPlugin,
        FileIOPlugin,
        HelmInstallPlugin,
        HelmRollbackPlugin,
        HelmStatusPlugin,
        HelmTestPlugin,
        HelmUninstallPlugin,
        HelmUpgradePlugin,
        HTTPClientPlugin,
        JSONParserPlugin,
        K8sApplyPlugin,
        K8sConnectPlugin,
        K8sCopyPlugin,
        K8sDeletePlugin,
        K8sEventsPlugin,
        K8sExecPlugin,
        K8sGetPlugin,
        K8sLogsPlugin,
        K8sRolloutPlugin,
        K8sScalePlugin,
        K8sScriptPlugin,
        K8sTopPlugin,
        LogPlugin,
        NetcatPlugin,
        OpenSearchPlugin,
        PingPlugin,
        PythonPlugin,
        SFTPPlugin,
        ShellExecPlugin,
        ShellScriptPlugin,
        SQLClientPlugin,
        SSHSessionClosePlugin,
        SSHSessionExecPlugin,
        SSHSessionOpenPlugin,
        SSHSessionScriptPlugin,
        SSHTunnelClosePlugin,
        SSHTunnelOpenPlugin,
        XMLParserPlugin,
    )

    plugin_classes: list[type] = [
        CSVParserPlugin,
        ExcelParserPlugin,
        FileIOPlugin,
        HelmInstallPlugin,
        HelmRollbackPlugin,
        HelmStatusPlugin,
        HelmTestPlugin,
        HelmUninstallPlugin,
        HelmUpgradePlugin,
        HTTPClientPlugin,
        JSONParserPlugin,
        K8sApplyPlugin,
        K8sConnectPlugin,
        K8sCopyPlugin,
        K8sDeletePlugin,
        K8sEventsPlugin,
        K8sExecPlugin,
        K8sGetPlugin,
        K8sLogsPlugin,
        K8sRolloutPlugin,
        K8sScalePlugin,
        K8sScriptPlugin,
        K8sTopPlugin,
        LogPlugin,
        NetcatPlugin,
        OpenSearchPlugin,
        PingPlugin,
        PythonPlugin,
        SFTPPlugin,
        ShellExecPlugin,
        ShellScriptPlugin,
        SQLClientPlugin,
        SSHSessionClosePlugin,
        SSHSessionExecPlugin,
        SSHSessionOpenPlugin,
        SSHSessionScriptPlugin,
        SSHTunnelClosePlugin,
        SSHTunnelOpenPlugin,
        XMLParserPlugin,
    ]

    _registry.clear()
    register_all_core_controls(_registry)
    clear_registry()
    for plugin_class in plugin_classes:
        register_plugin(plugin_class())
    yield
    # Fully undo the seeding: register_all_core_controls skip-if-present would
    # otherwise let test-local subclass versions leak into later test files.
    clear_registry()
    _registry.clear()


# ---------------------------------------------------------------------------
# Execution-state isolation + workbench mock
# ---------------------------------------------------------------------------


def _clear_execution_state() -> None:
    from wavecore.api.services import log_streaming_service
    from wavecore.api.services.executions import _storage as exec_storage
    from wavecore.api.services.workbench import _common as wb_common

    exec_storage._clear_storage()
    wb_common._clear_sessions_sync()
    log_streaming_service._session_logs.clear()
    log_streaming_support.clear_log_streaming()
    from wavecore.api.services.reports import jobs

    jobs.clear_jobs()


@pytest.fixture
def clear_execution_state(temp_storage_path: Path) -> Generator[None, None, None]:
    """Isolate executions storage, workbench sessions, log buffers, report jobs."""
    _clear_execution_state()
    yield
    _clear_execution_state()


@pytest.fixture
def mock_workbench_start() -> Generator[Any, None, None]:
    """No-op the workbench engine so test-type executions start without a run."""
    from wavecore.api.services.workbench import service as workbench_service

    with patch.object(workbench_service, "start_workbench_run") as mock_start:
        mock_start.return_value = {
            "session_id": "mock-session",
            "status": "running",
            "websocket_topic": "workbench:mock-session",
            "warnings": [],
        }
        yield mock_start


@pytest.fixture
def mock_sequential_start() -> Generator[Any, None, None]:
    """No-op the sequential driver so suite/regression executions stay inert."""
    with patch(
        "wavecore.api.services.executions._sequential.start_sequential_execution"
    ) as mock_start:
        mock_start.return_value = None
        yield mock_start
