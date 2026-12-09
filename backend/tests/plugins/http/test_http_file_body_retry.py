"""A retried file body is opened again and sent whole on each attempt (REQ-3.4.1.4)."""

import socket
import threading
from collections.abc import Generator
from pathlib import Path
from typing import Any
from unittest.mock import Mock

import pytest

PAYLOAD = b"retry-me-whole-please"


def _context(parameters: dict[str, Any]) -> dict[str, Any]:
    return {"parameters": parameters, "logger": Mock(), "variables": {}}


def _file_put(url: str, source: Path) -> dict[str, Any]:
    return {
        "method": "PUT",
        "url": url,
        "body_mode": "file",
        "file_source": str(source),
        "retry_count": 1,
        "retry_delay": 0.01,
        "retry_backoff_factor": 1,
        "timeout": 5,
    }


def _read_request(conn: socket.socket) -> bytes:
    """Read one request's head and its Content-Length body."""
    data = b""
    while b"\r\n\r\n" not in data:
        chunk = conn.recv(4096)
        if not chunk:
            return data
        data += chunk
    head, _, body = data.partition(b"\r\n\r\n")
    length = 0
    for line in head.split(b"\r\n")[1:]:
        name, _, value = line.partition(b":")
        if name.strip().lower() == b"content-length":
            length = int(value.strip())
    conn.settimeout(2)
    try:
        while len(body) < length:
            chunk = conn.recv(4096)
            if not chunk:
                break
            body += chunk
    except TimeoutError:
        pass
    return body


class _DropFirstServer:
    """Reads the first request whole, then closes it with no answer; answers the next with 200."""

    def __init__(self) -> None:
        self.sock = socket.create_server(("127.0.0.1", 0))
        self.bodies: list[bytes] = []
        self.url = f"http://127.0.0.1:{self.sock.getsockname()[1]}/upload"
        self.thread = threading.Thread(target=self._serve, daemon=True)

    def _serve(self) -> None:
        for attempt in range(2):
            try:
                conn, _ = self.sock.accept()
            except OSError:
                return
            with conn:
                self.bodies.append(_read_request(conn))
                if attempt == 1:
                    conn.sendall(
                        b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nOK"
                    )


@pytest.fixture
def drop_first_server() -> Generator[_DropFirstServer, None, None]:
    server = _DropFirstServer()
    server.thread.start()
    yield server
    server.sock.close()
    server.thread.join(timeout=5)


class TestFileBodyRetry:
    @pytest.mark.asyncio
    async def test_a_503_then_200_sends_the_whole_file_on_each_attempt(
        self, http_server: Any, tmp_path: Path
    ) -> None:
        from wavecore.plugins.http_client import HTTPClientPlugin

        source = tmp_path / "payload.txt"
        source.write_bytes(PAYLOAD)
        http_server.enqueue(status=503, body=b"busy")
        http_server.enqueue(status=200, body=b"stored")

        result = await HTTPClientPlugin().execute(
            _context(_file_put(f"{http_server.base_url}/upload", source))
        )

        assert result["status_code"] == 200
        assert [request["body"] for request in http_server.requests] == [PAYLOAD, PAYLOAD]

    @pytest.mark.asyncio
    async def test_a_connection_error_then_200_sends_the_whole_file_on_each_attempt(
        self, drop_first_server: _DropFirstServer, tmp_path: Path
    ) -> None:
        from wavecore.plugins.http_client import HTTPClientPlugin

        source = tmp_path / "payload.txt"
        source.write_bytes(PAYLOAD)

        result = await HTTPClientPlugin().execute(
            _context(_file_put(drop_first_server.url, source))
        )

        assert result["status_code"] == 200
        assert drop_first_server.bodies == [PAYLOAD, PAYLOAD]
