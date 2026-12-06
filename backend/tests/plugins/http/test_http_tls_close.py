"""An HTTPS reply the server closes right after sending (REQ-3.4.1.4)."""

import socket
import ssl
import struct
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import httpx
import pytest

from tests.plugins.http.conftest import TLSMaterial
from wavecore.plugins.http_client import HTTPClientPlugin

_BODY = b"closed at once"
_HTTP10_REPLY = b"HTTP/1.0 200 OK\r\nContent-Type: text/plain\r\n\r\n" + _BODY
_CLOSE_REPLY = (
    b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\n"
    + b"Content-Length: %d\r\n\r\n" % len(_BODY)
    + _BODY
)
_LARGE_BODY_SIZE = 32 * 1024 * 1024
_TOO_LARGE_REPLY = (
    b"HTTP/1.1 413 Payload Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
)
_PARTIAL_REPLY = (
    b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 100\r\n\r\npartial"
)


def _read_head(conn: ssl.SSLSocket) -> None:
    data = b""
    while b"\r\n\r\n" not in data:
        chunk = conn.recv(4096)
        if not chunk:
            return
        data += chunk


def _close_notify(conn: ssl.SSLSocket) -> None:
    """Sends the TLS close_notify, then closes the socket."""
    try:
        conn.unwrap().close()
    except (OSError, ssl.SSLError):
        conn.close()


def _no_close_notify(conn: ssl.SSLSocket) -> None:
    """Closes the socket with no TLS close_notify."""
    conn.close()


def _reset(conn: ssl.SSLSocket) -> None:
    """Breaks the connection: a TCP reset, with no TLS close_notify."""
    conn.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
    conn.close()


class _ClosingServer:
    """A TLS server that writes one scripted reply per connection and then ends it."""

    def __init__(
        self, material: TLSMaterial, reply: bytes, end: Callable[[ssl.SSLSocket], None]
    ) -> None:
        self._context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self._context.load_cert_chain(material.server_cert_path, material.server_key_path)
        self._listener = socket.create_server(("127.0.0.1", 0))
        self._listener.settimeout(0.2)
        self._reply = reply
        self._end = end
        self._stop = threading.Event()
        self.connections = 0
        self.port = self._listener.getsockname()[1]
        self._thread = threading.Thread(target=self._serve, daemon=True)

    def _serve(self) -> None:
        while not self._stop.is_set():
            try:
                raw, _ = self._listener.accept()
            except TimeoutError:
                continue
            except OSError:
                return
            self.connections += 1
            try:
                # CodeQL exclusion: CQL-TLS-001
                conn = self._context.wrap_socket(raw, server_side=True)
            except (OSError, ssl.SSLError):
                raw.close()
                continue
            try:
                _read_head(conn)
                conn.sendall(self._reply)
                self._end(conn)
            except (OSError, ssl.SSLError):
                conn.close()

    @property
    def url(self) -> str:
        return f"https://127.0.0.1:{self.port}/reply"

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._thread.join(timeout=5)
        self._listener.close()


@contextmanager
def _closing_server(
    material: TLSMaterial, reply: bytes, end: Callable[[ssl.SSLSocket], None]
) -> Iterator[_ClosingServer]:
    server = _ClosingServer(material, reply, end)
    server.start()
    try:
        yield server
    finally:
        server.stop()


async def _run(parameters: dict[str, Any], logger: Mock | None = None) -> dict[str, Any]:
    context = {"parameters": parameters, "logger": logger or Mock(), "variables": {}}
    return await HTTPClientPlugin().execute(context)


def _params(server: _ClosingServer, material: TLSMaterial, **extra: Any) -> dict[str, Any]:
    return {
        "method": "GET",
        "url": server.url,
        "ca_cert": material.ca_cert_path,
        "proxy_mode": "off",
        "timeout": 5,
        **extra,
    }


_CLOSES = pytest.mark.parametrize(
    ("reply", "end"),
    [
        pytest.param(_HTTP10_REPLY, _close_notify, id="http10-close-notify"),
        pytest.param(_HTTP10_REPLY, _no_close_notify, id="http10-no-close-notify"),
        pytest.param(_CLOSE_REPLY, _close_notify, id="connection-close-close-notify"),
        pytest.param(_CLOSE_REPLY, _no_close_notify, id="connection-close-no-close-notify"),
    ],
)


class TestAReplyFollowedByAnImmediateCloseIsRead:
    @_CLOSES
    async def test_the_block_passes_with_the_status_and_the_body(
        self, tls_material: TLSMaterial, reply: bytes, end: Callable[[ssl.SSLSocket], None]
    ) -> None:
        with _closing_server(tls_material, reply, end) as server:
            result = await _run(_params(server, tls_material))

        assert server.connections == 1
        assert (result["status_code"], result["body"]) == (200, _BODY.decode())

    @_CLOSES
    async def test_the_outputs_count_the_whole_body(
        self, tls_material: TLSMaterial, reply: bytes, end: Callable[[ssl.SSLSocket], None]
    ) -> None:
        with _closing_server(tls_material, reply, end) as server:
            result = await _run(_params(server, tls_material))

        assert result["size"] == len(_BODY)

    @_CLOSES
    async def test_a_reply_read_whole_is_not_retried(
        self, tls_material: TLSMaterial, reply: bytes, end: Callable[[ssl.SSLSocket], None]
    ) -> None:
        logger = Mock()
        with _closing_server(tls_material, reply, end) as server:
            with patch("asyncio.sleep", new_callable=AsyncMock):
                result = await _run(
                    _params(server, tls_material, retry_count=2, retry_delay=1), logger
                )

        assert result["status_code"] == 200
        assert server.connections == 1
        assert logger.warning.call_args_list == []


class TestABrokenReplyStillFails:
    async def test_a_reset_after_a_partial_reply_fails_the_block(
        self, tls_material: TLSMaterial
    ) -> None:
        with _closing_server(tls_material, _PARTIAL_REPLY, _reset) as server:
            params = _params(server, tls_material)
            with pytest.raises(httpx.TransportError):
                await _run(params)

        assert server.connections == 1

    async def test_a_close_after_a_partial_reply_fails_the_block(
        self, tls_material: TLSMaterial
    ) -> None:
        with _closing_server(tls_material, _PARTIAL_REPLY, _close_notify) as server:
            params = _params(server, tls_material)
            with pytest.raises(httpx.TransportError):
                await _run(params)

        assert server.connections == 1

    @pytest.mark.parametrize("end", [_reset, _close_notify], ids=["reset", "close-notify"])
    async def test_a_broken_reply_is_retried_up_to_the_retry_count(
        self, tls_material: TLSMaterial, end: Callable[[ssl.SSLSocket], None]
    ) -> None:
        logger = Mock()
        with _closing_server(tls_material, _PARTIAL_REPLY, end) as server:
            params = _params(server, tls_material, retry_count=2, retry_delay=1)
            with patch("asyncio.sleep", new_callable=AsyncMock):
                with pytest.raises(httpx.TransportError):
                    await _run(params, logger)

        assert server.connections == 3
        assert len(logger.warning.call_args_list) == 2


def _large_body(kind: str, tmp_path: Path) -> dict[str, Any]:
    if kind == "text":
        return {"body": "x" * _LARGE_BODY_SIZE}
    source = tmp_path / "upload.bin"
    source.write_bytes(b"x" * _LARGE_BODY_SIZE)
    return {"body_mode": "file", "file_source": str(source)}


_UNREAD_BODY = pytest.mark.parametrize(
    ("kind", "end"),
    [
        pytest.param("text", _reset, id="text-reset"),
        pytest.param("text", _no_close_notify, id="text-close"),
        pytest.param("file", _reset, id="file-reset"),
        pytest.param("file", _no_close_notify, id="file-close"),
    ],
)


class TestAServerThatClosesBeforeReadingTheBody:
    @_UNREAD_BODY
    async def test_the_block_fails_with_a_transport_error(
        self,
        tls_material: TLSMaterial,
        tmp_path: Path,
        kind: str,
        end: Callable[[ssl.SSLSocket], None],
    ) -> None:
        with _closing_server(tls_material, _TOO_LARGE_REPLY, end) as server:
            params = _params(server, tls_material, method="POST", **_large_body(kind, tmp_path))
            with pytest.raises((httpx.TransportError, OSError)) as failure:
                await _run(params)

        assert isinstance(failure.value, httpx.TransportError)
        assert server.connections == 1
        assert "Bad file descriptor" not in str(failure.value)

    @_UNREAD_BODY
    async def test_the_failed_request_is_retried_up_to_the_retry_count(
        self,
        tls_material: TLSMaterial,
        tmp_path: Path,
        kind: str,
        end: Callable[[ssl.SSLSocket], None],
    ) -> None:
        logger = Mock()
        with _closing_server(tls_material, _TOO_LARGE_REPLY, end) as server:
            params = _params(
                server,
                tls_material,
                method="POST",
                retry_count=2,
                retry_delay=1,
                **_large_body(kind, tmp_path),
            )
            with patch("asyncio.sleep", new_callable=AsyncMock):
                with pytest.raises((httpx.TransportError, OSError)) as failure:
                    await _run(params, logger)

        assert isinstance(failure.value, httpx.TransportError)
        assert server.connections == 3
        assert len(logger.warning.call_args_list) == 2
