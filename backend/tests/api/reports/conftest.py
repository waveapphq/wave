"""Shared fixtures for the report generation tests (REQ-3.7.2.1..3.7.2.8)."""

import contextlib
from collections.abc import Generator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from tests import log_streaming_support
from wavecore.api.services import log_streaming_service
from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.workbench import _common as wb_common


@pytest.fixture(autouse=True)
def clear_report_state(temp_storage_path: Path) -> Generator[None, None, None]:
    """Isolate executions storage, workbench sessions, log buffers, and jobs."""
    _clear_all_state()
    yield
    _clear_all_state()


def _clear_all_state() -> None:
    exec_storage._clear_storage()
    wb_common._clear_sessions_sync()
    log_streaming_service._session_logs.clear()
    log_streaming_support.clear_log_streaming()
    with contextlib.suppress(ImportError):
        from wavecore.api.services.reports import jobs

        jobs.clear_jobs()


@pytest.fixture
def client() -> Generator[TestClient, None, None]:
    """Context-managed client: report job tasks spawned during a request keep
    running on the portal loop so tests can await them."""
    from wavecore.api.app import app

    with TestClient(app) as test_client:
        yield test_client
