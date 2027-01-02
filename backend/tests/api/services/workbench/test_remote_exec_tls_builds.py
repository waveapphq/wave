"""HTTP and Kubernetes Blocks in a Remote Execution body carry the fitting TLS builds (REQ-3.4.1.3).

Before the request of an HTTP Client Block or a Kubernetes Block, the remote run pushes the
`cryptography` and `cffi` builds that fit the host, each once per worker; a host no build
fits gets none and runs the Block as before.
"""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from tests.api.test_workbench_remote_exec import (
    HTTP_BODY_CONFIG,
    K8S_BODY_CONFIGS,
    _make_plugin_node,
    _make_remote_node,
    _make_session,
    _passing_run_result,
    _run_container,
    _ssh_registry_with,
)
from tests.core.remote_exec.test_wheel_carry import probe, wheel_cache, wheel_entry, x86_glibc_cache
from wavecore.api.services.workbench import remote_exec as _remote_exec

TLS_BUILDS = [wheel_entry("cryptography")["file"], wheel_entry("cffi")["file"]]
FITTING: dict[str, Any] = probe((3, 12))
BEYOND: dict[str, Any] = probe((3, 15))
K8S_BLOCKS = sorted(block for block in K8S_BODY_CONFIGS if block.startswith("k8s-"))


@pytest.fixture(autouse=True)
def _registered_plugins() -> Iterator[None]:
    """Register the HTTP Client and every Kubernetes Block the body runs."""
    from wavecore.controls.registry import _registry, register_all_core_controls
    from wavecore.core.plugin_registry import clear_registry, register_plugin
    from wavecore.plugins.http_client import HTTPClientPlugin
    from wavecore.plugins.k8s_apply import K8sApplyPlugin
    from wavecore.plugins.k8s_connect import K8sConnectPlugin
    from wavecore.plugins.k8s_copy import K8sCopyPlugin
    from wavecore.plugins.k8s_delete import K8sDeletePlugin
    from wavecore.plugins.k8s_events import K8sEventsPlugin
    from wavecore.plugins.k8s_exec import K8sExecPlugin
    from wavecore.plugins.k8s_get import K8sGetPlugin
    from wavecore.plugins.k8s_logs import K8sLogsPlugin
    from wavecore.plugins.k8s_rollout import K8sRolloutPlugin
    from wavecore.plugins.k8s_scale import K8sScalePlugin
    from wavecore.plugins.k8s_script import K8sScriptPlugin
    from wavecore.plugins.k8s_top import K8sTopPlugin

    _registry.clear()
    register_all_core_controls(_registry)
    clear_registry()
    for plugin in (
        HTTPClientPlugin,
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
    ):
        register_plugin(plugin())
    yield
    clear_registry()


@pytest.fixture
def wheels(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A wheel cache holding every compiled package for Python 3.10 to 3.14 on x86_64 / glibc."""
    return wheel_cache(monkeypatch, tmp_path / "cache", x86_glibc_cache())


class _Host:
    """One worker on the remote host and the order of what reaches it: wheel lines and runs."""

    def __init__(self, found: dict[str, Any]) -> None:
        self.events: list[tuple[str, Any]] = []
        self.worker = MagicMock()
        self.worker.host = "prod-host"
        self.worker.probe = found
        self.worker.wheels = set()
        self.worker.process.stdin.write = MagicMock(side_effect=self._line)
        self.worker.process.stdin.drain = AsyncMock()

    def _line(self, text: str) -> None:
        for line in text.splitlines():
            if line.strip():
                names = [wheel["name"] for wheel in json.loads(line)["wheels"]]
                self.events.append(("push", names))

    def run(self, worker: Any, element_type: str, *args: Any, **kwargs: Any) -> dict[str, Any]:
        self.events.append(("run", element_type))
        return _passing_run_result()


async def _run_body(host: _Host, blocks: list[str]) -> None:
    """One Remote Execution whose body runs the given Blocks in a chain."""
    registry, _ = _ssh_registry_with("host-sess-1")
    session = _make_session(registry)
    configs = {"http-client": dict(HTTP_BODY_CONFIG), **K8S_BODY_CONFIGS}
    node_map: dict[str, Any] = {"rex-1": _make_remote_node("rex-1", session_id="host-sess-1")}
    adj: dict[str, list[tuple[str, str | None]]] = {}
    previous = "rex-1"
    handle: str | None = "body"
    for index, block in enumerate(blocks):
        node_id = f"body-{index}"
        node_map[node_id] = _make_plugin_node(node_id, block, dict(configs[block]))
        adj.setdefault(previous, []).append((node_id, handle))
        previous, handle = node_id, None
    with (
        patch.object(_remote_exec, "open_worker", AsyncMock(return_value=host.worker)),
        patch.object(_remote_exec, "run_on_worker", AsyncMock(side_effect=host.run)),
        patch.object(_remote_exec, "close_worker", AsyncMock()),
    ):
        await _run_container("rex-1", node_map, adj, session)


class TestTheBuildsGoAheadOfTheRequest:
    """The fitting builds reach the worker before the Block's request."""

    async def test_an_http_client_block_gets_the_builds_first(self, wheels: Path) -> None:
        host = _Host(FITTING)

        await _run_body(host, ["http-client"])

        assert host.events == [("push", TLS_BUILDS), ("run", "http-client")]

    @pytest.mark.parametrize("block", K8S_BLOCKS)
    async def test_a_kubernetes_block_gets_the_builds_first(self, wheels: Path, block: str) -> None:
        host = _Host(FITTING)

        await _run_body(host, [block])

        assert host.events == [("push", TLS_BUILDS), ("run", block)]


class TestOncePerWorker:
    """Later Blocks on the same worker reuse the builds it already holds."""

    async def test_two_http_client_blocks_push_once(self, wheels: Path) -> None:
        host = _Host(FITTING)

        await _run_body(host, ["http-client", "http-client"])

        assert host.events == [
            ("push", TLS_BUILDS),
            ("run", "http-client"),
            ("run", "http-client"),
        ]

    async def test_an_http_client_and_a_kubernetes_block_push_once(self, wheels: Path) -> None:
        host = _Host(FITTING)

        await _run_body(host, ["http-client", "k8s-get"])

        assert host.events == [
            ("push", TLS_BUILDS),
            ("run", "http-client"),
            ("run", "k8s-get"),
        ]

    async def test_another_worker_gets_its_own_copy(self, wheels: Path) -> None:
        first, second = _Host(FITTING), _Host(FITTING)

        await _run_body(first, ["k8s-get"])
        await _run_body(second, ["k8s-get"])

        assert second.events == [("push", TLS_BUILDS), ("run", "k8s-get")]


class TestAHostNoBuildFits:
    """No fitting build: nothing is pushed and the Block runs as before."""

    @pytest.mark.parametrize("block", ["http-client", "k8s-get"])
    async def test_the_block_runs_with_no_push(self, wheels: Path, block: str) -> None:
        host = _Host(BEYOND)

        await _run_body(host, [block])

        assert host.events == [("run", block)]
