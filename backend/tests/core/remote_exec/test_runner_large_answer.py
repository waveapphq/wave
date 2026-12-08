"""A worker answer of any size arrives whole over a real SSH channel (REQ-3.4.1.3)."""

import asyncio
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import asyncssh
import pytest

from tests.plugins.ssh.conftest import NoAuthServer, ssh_server
from wavecore.core.remote_exec.runner import WorkerHandle, close_worker, run_on_worker

_TRUST: dict[str, Any] = {
    "source": "builtin",
    "additional_pem": "",
    "additional_count": 0,
    "builtin_label": "June 2026",
}


def _answer_body(size: int) -> str:
    """A body of ``size`` characters, the shape a large Kubernetes list takes."""
    return ("abcdefghij" * (size // 10 + 1))[:size]


class _AnswersWithABody:
    """A remote command that answers each request line with one body of the asked size."""

    async def handle(self, process: Any) -> None:
        while line := await process.stdin.readline():
            request = json.loads(line)
            size = int(request["params"]["size"])
            answer = {
                "id": request["id"],
                "return_value": {"body": _answer_body(size)},
                "logs": [],
                "status": "passed",
                "error": None,
            }
            process.stdout.write(json.dumps(answer) + "\n")
            await process.stdout.drain()
        process.exit(0)


@asynccontextmanager
async def _worker_over_ssh() -> AsyncIterator[WorkerHandle]:
    """A worker handle on a real asyncssh channel, as Remote Execution opens one on a host."""
    server = _AnswersWithABody()
    async with (
        ssh_server(NoAuthServer, process_factory=server.handle) as port,
        asyncssh.connect("127.0.0.1", port, username="wave", known_hosts=None) as conn,
    ):
        process = await conn.create_process("worker")
        worker = WorkerHandle(process=process, host="prod-host", interpreter="python3")
        try:
            yield worker
        finally:
            await close_worker(worker)


class TestALargeAnswerArrivesWhole:
    @pytest.mark.parametrize("size", [1_000, 4_000_000, 15_000_000], ids=["1KB", "4MB", "15MB"])
    async def test_the_answer_body_arrives_whole(self, size: int) -> None:
        async with _worker_over_ssh() as worker:
            result = await asyncio.wait_for(
                run_on_worker(worker, "k8s-get", {"size": size}, {}, _TRUST), timeout=30
            )

        assert result["status"] == "passed"
        assert len(result["return_value"]["body"]) == size
        assert result["return_value"]["body"] == _answer_body(size)

    async def test_a_small_answer_after_a_large_one_still_arrives(self) -> None:
        async with _worker_over_ssh() as worker:
            large = await asyncio.wait_for(
                run_on_worker(worker, "k8s-get", {"size": 4_000_000}, {}, _TRUST), timeout=30
            )
            small = await asyncio.wait_for(
                run_on_worker(worker, "k8s-get", {"size": 12}, {}, _TRUST), timeout=30
            )

        assert len(large["return_value"]["body"]) == 4_000_000
        assert small["return_value"]["body"] == _answer_body(12)
