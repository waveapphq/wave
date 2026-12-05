"""A Session ID or Tunnel ID bound to a variable: empty and null each say so (REQ-3.4.1.3).

The row is resolved as a run resolves it, with the block's own null policies and trim, then
the block validates what came out: a variable holding an empty string fails with the "set but
empty" sentence naming the Open block that makes the handle, and a variable that was never
written keeps the shared null text (REQ-3.1.3.21).
"""

import re
from typing import Any

import pytest

from tests.plugins.ssh.conftest import EMPTY_SESSION_ID, EMPTY_TUNNEL_ID, SESSION_ID
from wavecore.core.execution import plugin_executor
from wavecore.core.expressions.errors import NullValueError
from wavecore.plugins.base import PluginBase
from wavecore.plugins.ssh_session_close import SSHSessionClosePlugin
from wavecore.plugins.ssh_session_exec import SSHSessionExecPlugin
from wavecore.plugins.ssh_session_script import SSHSessionScriptPlugin
from wavecore.plugins.ssh_tunnel_close import SSHTunnelClosePlugin
from wavecore.plugins.ssh_tunnel_open import SSHTunnelOpenPlugin

VARIABLE = "ssh_handle"

# Each block, the row that names its handle, and the other rows it needs to pass.
BLOCKS = [
    pytest.param(SSHSessionExecPlugin, "session_id", {"command": "echo ok"}, id="session-exec"),
    pytest.param(
        SSHSessionScriptPlugin, "session_id", {"script": "echo hello"}, id="session-script"
    ),
    pytest.param(SSHSessionClosePlugin, "session_id", {}, id="session-close"),
    pytest.param(
        SSHTunnelOpenPlugin,
        "session_id",
        {"remote_host": "db.internal.net", "remote_port": 5432},
        id="tunnel-open",
    ),
    pytest.param(SSHTunnelClosePlugin, "tunnel_id", {}, id="tunnel-close"),
]
EMPTY_TEXT = {"session_id": EMPTY_SESSION_ID, "tunnel_id": EMPTY_TUNNEL_ID}


def exact(message: str) -> str:
    return f"^{re.escape(message)}$"


def resolved(plugin: PluginBase, row: str, rest: dict[str, Any], value: Any) -> dict[str, Any]:
    """The block's rows as a run resolves them, the handle row bound to a variable."""
    declared = plugin.metadata["parameters"]
    types, trim, _references, _wire = plugin_executor.derive_parameter_metadata(declared)
    return plugin_executor.resolve_parameters(
        parameters={row: VARIABLE, **rest},
        expression_fields={row},
        variables={VARIABLE: value},
        parameter_types=types,
        trim_fields=trim,
        null_policies=plugin_executor.null_policy_fields(declared),
    )


class TestBoundToAVariable:
    """The handle row reads a variable SSH Session Open or SSH Tunnel Open was bound to."""

    @pytest.mark.parametrize(("block", "row", "rest"), BLOCKS)
    async def test_a_variable_holding_a_handle_passes(
        self, block: type[PluginBase], row: str, rest: dict[str, Any]
    ) -> None:
        plugin = block()

        params = resolved(plugin, row, rest, SESSION_ID)

        assert params[row] == SESSION_ID
        await plugin.validate(params)

    @pytest.mark.parametrize(("block", "row", "rest"), BLOCKS)
    async def test_a_variable_holding_an_empty_text_says_what_it_points_at_is_empty(
        self, block: type[PluginBase], row: str, rest: dict[str, Any]
    ) -> None:
        plugin = block()
        params = resolved(plugin, row, rest, "")
        assert params[row] == ""

        with pytest.raises(ValueError, match=exact(EMPTY_TEXT[row])):
            await plugin.validate(params)

    @pytest.mark.parametrize(("block", "row", "rest"), BLOCKS)
    def test_a_variable_never_written_keeps_the_null_text(
        self, block: type[PluginBase], row: str, rest: dict[str, Any]
    ) -> None:
        plugin = block()

        with pytest.raises(NullValueError, match=exact(f"'{row}' is null")):
            resolved(plugin, row, rest, None)
