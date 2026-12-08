"""How a Get Tables or Get fields pull reaches its server: the workbench's live SSH sessions.

A loopback Host on the Local Port of a test's SSH Tunnel Open Block goes through that live
tunnel; a Block inside a Remote Execution body goes through a forward on the remote host's
live session; with nothing live the pull fails at once (REQ-3.4.1.6, REQ-3.4.1.15, SQL-12,
OS-13).
"""

import asyncio
import logging
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from typing import Any

import anyio.from_thread
import asyncssh

from wavecore.api.exceptions import UnprocessableEntityException
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.workbench import _common as wb_common
from wavecore.api.services.workbench.graph import _build_adjacency_list
from wavecore.api.services.workbench.node_helpers import _extract_node_fields
from wavecore.api.services.workbench.remote_exec import (
    _resolve_session_id,
    find_enclosing_remote_container,
    live_body_session,
)
from wavecore.core.expressions.errors import InvalidExpressionError, NullValueError
from wavecore.plugins._ssh_forward import start_forwarder
from wavecore.plugins._ssh_session import open_tunnel_channel, resolve_tunnel

logger = logging.getLogger(__name__)

RUN_SESSION_AND_TUNNEL = "Run SSH Session Open and SSH Tunnel Open first, then try again"
RUN_TUNNEL = "Run SSH Tunnel Open first, then try again"
RUN_SESSION = "Run SSH Session Open first, then try again"
# Bounds the forward's first channel, as each pull bounds its connect.
CONNECT_TIMEOUT = 30
_LOOPBACK = ("127.0.0.1", "localhost")
_TUNNEL_OPEN = "ssh-tunnel-open"
# The forward's own channel ids never name a tunnel record, so each client opens its channel.
_NO_TUNNEL = ""


class ForwardRefused(Exception):
    """The remote host's SSH server would not forward the pull's connection."""


@dataclass(frozen=True)
class Forward:
    """A Block inside a Remote Execution body: reached through the remote host's live session."""

    record: dict[str, Any]
    loop: asyncio.AbstractEventLoop


@dataclass(frozen=True)
class PullRoute:
    """The way one pull goes: through a live tunnel's far end, or a forward; key splits caches."""

    key: str
    far_host: str = ""
    far_port: int = 0
    forward: Forward | None = None


DIRECT = PullRoute("direct")


def route_for(test_id: str | None, block_id: str | None, host: str, port: int) -> PullRoute:
    """The route of the Block's pull; refused at once, naming the SSH Blocks still to run."""
    if not block_id:
        return DIRECT
    session_id, session = _workbench_session(test_id)
    nodes, edges = _canvas(test_id, session)
    if block_id not in nodes:
        return DIRECT
    adjacency = _build_adjacency_list(edges)
    container_id = find_enclosing_remote_container(str(block_id), adjacency, nodes)
    if container_id is not None:
        return _remote_route(nodes[container_id], session_id, session)
    if host.strip() not in _LOOPBACK:
        return DIRECT
    tunnel_blocks = [node for node in nodes.values() if _tunnel_on(node, port)]
    if not tunnel_blocks:
        return DIRECT
    registry = None if session is None else session.get("ssh_session_registry")
    route = resolve_tunnel(host, port, registry)
    if route is not None:
        return PullRoute(
            f"tunnel:{route.far_host}:{route.far_port}", route.far_host, route.far_port
        )
    if any(_session_live(node, session_id, session) for node in tunnel_blocks):
        raise UnprocessableEntityException(RUN_TUNNEL)
    raise UnprocessableEntityException(RUN_SESSION_AND_TUNNEL)


def _canvas(
    test_id: str | None, session: dict[str, Any] | None
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """The test's Blocks and edges as saved, joined by what the workbench last ran of it."""
    test = test_service.get_test(test_id) if test_id else None
    graphs = [(test or {}).get("workflow") or {}, (session or {}).get("run_body") or {}]
    nodes: dict[str, Any] = {}
    edges: dict[tuple[Any, Any, Any], dict[str, Any]] = {}
    for graph in graphs:
        for node in graph.get("nodes") or []:
            nodes.setdefault(node.get("id"), node)
        for edge in graph.get("edges") or []:
            edges.setdefault(
                (edge.get("source"), edge.get("target"), edge.get("sourceHandle")), edge
            )
    return nodes, list(edges.values())


def _workbench_session(test_id: str | None) -> tuple[str, dict[str, Any] | None]:
    """The workbench session that holds the test's live SSH sessions, if any."""
    session_id = wb_common._user_active_session.get(wb_common.DEFAULT_USER_ID, "")
    session = wb_common._workbench_sessions.get(session_id)
    if session is None or session.get("test_id") != test_id:
        return session_id, None
    return session_id, session


def _remote_route(
    container: dict[str, Any], session_id: str, session: dict[str, Any] | None
) -> PullRoute:
    live = None
    if session is not None:
        live = live_body_session(container, session.get("variables") or {}, session, session_id)
    if live is None:
        raise UnprocessableEntityException(RUN_SESSION)
    record, session_ref = live
    loop = anyio.from_thread.run_sync(asyncio.get_running_loop)
    return PullRoute(f"remote:{session_ref}", forward=Forward(record, loop))


def _tunnel_on(node: dict[str, Any], port: int) -> bool:
    """An SSH Tunnel Open Block whose Local Port is written as this port."""
    data = node.get("data") or {}
    if data.get("elementType") != _TUNNEL_OPEN:
        return False
    local_port = ((data.get("config") or {}).get("values") or {}).get("local_port")
    return str(local_port).strip() == str(port)


def _session_live(tunnel_block: dict[str, Any], session_id: str, session: Any) -> bool:
    """Whether the SSH session a Tunnel Open Block names is live in the workbench."""
    if session is None:
        return False
    nf = _extract_node_fields(tunnel_block)
    try:
        session_ref = _resolve_session_id(nf, session.get("variables") or {}, session_id)
    except (InvalidExpressionError, NullValueError):
        return False
    registry = session.get("ssh_session_registry")
    return bool(registry and session_ref and registry.get(session_ref))


@contextmanager
def forwarded(forward: Forward, host: str, port: int) -> Iterator[int]:
    """A loopback port whose connections reach host:port from the remote host while held."""
    opened = asyncio.run_coroutine_threadsafe(
        _open_forward(forward.record, host, port), forward.loop
    )
    forwarder = opened.result(CONNECT_TIMEOUT + 1)
    try:
        yield forwarder.get_port()
    finally:
        forward.loop.call_soon_threadsafe(forwarder.close)


async def _open_forward(record: dict[str, Any], host: str, port: int) -> Any:
    """Check the remote host forwards at all, then listen on a free loopback port."""
    try:
        pair = await asyncio.wait_for(open_tunnel_channel(record, host, port), CONNECT_TIMEOUT)
    except OSError as exc:
        if _prohibited(exc):
            raise ForwardRefused(
                f"{record['host']} refused port forwarding, so WAVE cannot reach "
                f"{host}:{port} from it"
            ) from None
    else:
        with suppress(Exception):
            pair[1].close()
    return await start_forwarder(record, _NO_TUNNEL, 0, host, port, logger)


def _prohibited(exc: BaseException) -> bool:
    refusal = exc.__cause__
    return (
        isinstance(refusal, asyncssh.ChannelOpenError)
        and refusal.code == asyncssh.OPEN_ADMINISTRATIVELY_PROHIBITED
    )
