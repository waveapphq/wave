"""Runs of a saved Test or Function on the Workbench's open canvas, driven over HTTP."""

import time
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from tests.api.save_body_support import (
    Json,
    block,
    function_body,
    log_block,
    make_test,
    start_edge,
    token,
)
from wavecore.api.services import artifact_service

WAIT_SECONDS = 20
ENDED = {"passed", "failed", "stopped", "skipped"}
CLEAR_EVERYTHING = {
    "console_logs": True,
    "variable_values": True,
    "input_values": True,
    "files": True,
}


def data_of(response: Any) -> Any:
    """The body of a 200 answer, out of its data envelope when it has one."""
    assert response.status_code == 200, response.text
    body = response.json()
    return body.get("data", body)


def wire(*nodes: Json) -> list[Json]:
    """The wires that run the nodes one after another; the first one's is made with the Test."""
    ids = [node["id"] for node in nodes]
    return [
        {"id": f"e-{source}-{target}", "source": source, "target": target}
        for source, target in zip(ids, ids[1:], strict=False)
    ]


def say(node_id: str, text: str, level: str = "INFO") -> Json:
    """A Log Block that writes one line at one level."""
    node = log_block(node_id, repr(text))
    node["data"]["config"]["values"]["level"] = level
    return node


def fails(node_id: str = "boom") -> Json:
    """A Block that passes the save checks and fails its run."""
    return log_block(node_id, "str(1 / 0)")


def waits(node_id: str = "wait", milliseconds: int = 200) -> Json:
    """A Delay Block, which keeps the run going."""
    return block(node_id, "delay", {"duration": milliseconds})


# The Test variable a quiet Block sets.
COUNT: Json = {"count": {"type": "integer", "value": 0}}


def quiet(node_id: str = "quiet") -> Json:
    """A Block whose only lines are DEBUG; its Test declares COUNT."""
    return block(node_id, "variable-setter", {"variables": {"count": 7}})


def _wait(read: Callable[[], str], wanted: Iterable[str]) -> str:
    names = set(wanted)
    deadline = time.monotonic() + WAIT_SECONDS
    while (status := read()) not in names:
        assert time.monotonic() < deadline, f"the run is still {status}"
        time.sleep(0.01)
    return status


class Canvas:
    """The person's one open canvas on a started app."""

    def __init__(self, client: TestClient) -> None:
        self.client = client
        name = f"Canvas-{token()}"
        created = client.post("/environments", json={"name": name})
        assert created.status_code == 201, created.text
        self.environment_id = str(data_of_created(created)["id"])

    def test(self, *nodes: Json, name: str = "Canvas") -> str:
        """A saved Test that runs the nodes in order."""
        body = make_test(name, list(nodes), variables=COUNT, edges=wire(*nodes))
        created = self.client.post("/tests", json=body)
        assert created.status_code == 201, created.text
        return str(data_of_created(created)["id"])

    def loop_test(self, inner: Json, times: int) -> str:
        """A saved Test whose For Loop runs one Block a number of times."""
        loop = block("loop", "for", {"mode": "count", "count": times})
        body = {"id": "e-loop-body", "source": "loop", "target": inner["id"]}
        nodes = [loop, inner]
        payload = make_test("Loop", nodes, edges=[{**body, "sourceHandle": "body"}])
        created = self.client.post("/tests", json=payload)
        assert created.status_code == 201, created.text
        return str(data_of_created(created)["id"])

    def function(self, *nodes: Json, name: str = "canvas_fn") -> str:
        """A library Function that runs the nodes in order."""
        edges = [start_edge(nodes[0]["id"]), *wire(*nodes)]
        body = function_body(name, workflow={"nodes": list(nodes), "edges": edges})
        created = self.client.post("/functions", json=body)
        assert created.status_code == 201, created.text
        return str(data_of_created(created)["id"])

    def post_run(self, test_id: str, **extra: Any) -> Any:
        body = {"test_id": test_id, "environment_id": self.environment_id, **extra}
        return self.client.post("/workbench/run", json=body)

    def start(self, test_id: str, **extra: Any) -> str:
        """Start a run of the Test; the session's id."""
        return str(data_of(self.post_run(test_id, **extra))["session_id"])

    def run(self, test_id: str, **extra: Any) -> str:
        """Run the Test to its end; the session's id."""
        return self.ended(self.start(test_id, **extra))

    def run_function(self, function_id: str, **extra: Any) -> str:
        """Run the Function opened on its own to its end; the session's id."""
        body = {"version": "1.0.0", "environment_id": self.environment_id, **extra}
        response = self.client.post(f"/functions/{function_id}/run", json=body)
        return self.ended(str(data_of(response)["session_id"]))

    def status(self, session_id: str) -> str:
        return str(data_of(self.client.get(f"/workbench/{session_id}/status"))["status"])

    def reaches(self, session_id: str, wanted: Iterable[str]) -> str:
        """Wait until the session has one of the wanted statuses."""
        return _wait(lambda: self.status(session_id), wanted)

    def reaches_execution(self, execution_id: str, wanted: Iterable[str]) -> str:
        """Wait until the run started outside the Workbench has one of the wanted statuses."""

        def _status() -> str:
            return str(data_of(self.client.get(f"/executions/{execution_id}"))["status"])

        return _wait(_status, wanted)

    def ended(self, session_id: str) -> str:
        self.reaches(session_id, ENDED)
        return session_id

    def read(self, **query: Any) -> Json:
        """The console's log read: its lines, lowest level and counts."""
        return dict(data_of(self.client.get("/workbench/session/logs", params=query)))

    def messages(self, **query: Any) -> list[str]:
        return [line["message"] for line in self.read(**query)["lines"]]

    def said(self) -> list[str]:
        """What the canvas's Log Blocks wrote, without WAVE's own SYSTEM lines."""
        return self.messages(system_logs=False)

    def write_file(self, session_id: str, name: str) -> None:
        """A file the session's run left behind in artifact://."""
        folder = self.folder(session_id)
        assert folder.is_dir()
        (folder / name).write_text(f"{name} of {session_id}", encoding="utf-8")

    def folder(self, session_id: str) -> Path:
        return artifact_service.session_artifacts_dir(session_id)

    def files(self) -> list[str]:
        response = self.client.get("/workbench/session/artifacts")
        assert response.status_code == 200, response.text
        return [item["path"] for item in response.json()["items"]]

    def clear(self, choices: Json | None = None) -> None:
        """Close the canvas, or reset it by the given choices."""
        response = self.client.request("DELETE", "/workbench/session", json=choices)
        assert data_of(response) == {"cleared": True}


def data_of_created(response: Any) -> Json:
    """The entity a 201 answer holds, out of its data envelope when it has one."""
    body: Json = response.json()
    entity: Json = body.get("data", body)
    return entity
