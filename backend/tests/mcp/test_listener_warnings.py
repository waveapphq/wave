"""The MCP listener starts without a deprecation warning (REQ-5.2.7.1)."""

import pytest

from tests.child_pytest_support import run_child_pytest

pytestmark = pytest.mark.timeout(120)

FILES = ("tests/mcp/test_lifecycle.py", "tests/mcp/test_listener_round_trip.py")


def test_the_listener_loads_no_deprecated_websocket_code() -> None:
    run = run_child_pytest(*FILES)

    output = run.stdout + run.stderr
    assert run.returncode == 0, output
    assert "websockets.legacy is deprecated" not in output, output
    assert "websockets.server.WebSocketServerProtocol is deprecated" not in output, output
