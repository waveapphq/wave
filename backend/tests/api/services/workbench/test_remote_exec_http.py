"""An HTTP Block inside a Remote Execution body (REQ-3.4.1.4, HTTP-11, HTTP-12, HTTP-15)."""

import base64
import hashlib
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from tests.api.services.workbench.test_remote_exec_path_schemes import (
    HOST_SESSION,
    _bundle_worker,
    _node,
    _run_body,
    _session,
)
from tests.core.remote_exec.test_bundle_http import _Handler, _Target, _target
from wavecore.api.services import log_streaming_service
from wavecore.api.services.workbench import _common as wb_common
from wavecore.api.services.workbench import remote_exec as _remote_exec

HOST = "prod-host"
PAYLOAD = b"\x00\xffwave-side payload\n"
_BINDINGS = {"status_code": "code", "size": "got_size", "sha256": "got_sha", "body": "got_body"}


def exact(message: str) -> str:
    return f"^{re.escape(message)}$"


@pytest.fixture(autouse=True)
def _registered_plugins() -> Iterator[None]:
    from wavecore.controls.registry import _registry, register_all_core_controls
    from wavecore.core.plugin_registry import clear_registry, register_plugin
    from wavecore.plugins.http_client import HTTPClientPlugin

    _registry.clear()
    register_all_core_controls(_registry)
    clear_registry()
    register_plugin(HTTPClientPlugin())
    yield
    clear_registry()
    wb_common._workbench_sessions.clear()
    log_streaming_service._session_logs.clear()
    log_streaming_service._session_registries.clear()


@pytest.fixture(autouse=True)
def _no_proxy_variables(monkeypatch: pytest.MonkeyPatch) -> None:
    for variable in ("HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY"):
        monkeypatch.delenv(variable, raising=False)
        monkeypatch.delenv(variable.lower(), raising=False)


def _folders(tmp_path: Path) -> dict[str, Any]:
    """A run whose Test Data and Artifacts folders each hold payload.bin."""
    testdata, artifacts = tmp_path / "testdata", tmp_path / "artifacts"
    for folder in (testdata, artifacts):
        folder.mkdir()
        (folder / "payload.bin").write_bytes(PAYLOAD)
    return _session(testdata, artifacts)


def _http(url: str, **values: Any) -> dict[str, Any]:
    return {"method": "POST", "url": url, "timeout": 5, "proxy_mode": "off", **values}


async def _run_http(
    values: dict[str, Any], session: dict[str, Any], bindings: dict[str, str] | None = None
) -> dict[str, Any]:
    return await _run_body(
        values,
        [],
        {},
        element_type="http-client",
        bindings=bindings or _BINDINGS,
        session=session,
    )


class TestAWaveSideFileBodyIsReadOnWave:
    @pytest.mark.parametrize("scheme", ["testdata://", "artifact://"])
    async def test_the_file_body_reaches_the_target(self, tmp_path: Path, scheme: str) -> None:
        session = _folders(tmp_path)
        with _target() as target:
            variables = await _run_http(
                _http(
                    f"{target.base}/store",
                    method="PUT",
                    body_mode="file",
                    file_source=f"{scheme}payload.bin",
                ),
                session,
            )
            [hit] = target.hits

        assert hit["body"] == PAYLOAD
        assert variables["code"] == 200

    @pytest.mark.parametrize("scheme", ["testdata://", "artifact://"])
    async def test_a_multipart_file_part_reaches_the_target(
        self, tmp_path: Path, scheme: str
    ) -> None:
        session = _folders(tmp_path)
        parts = [
            {"kind": "text", "name": "note", "value": "hello"},
            {"kind": "file", "name": "doc", "source": f"{scheme}payload.bin"},
        ]
        with _target() as target:
            await _run_http(
                _http(f"{target.base}/store", body_mode="multipart", parts=parts), session
            )
            [hit] = target.hits

        assert hit["content_type"].startswith("multipart/form-data; boundary=")
        assert b'name="doc"; filename="payload.bin"' in hit["body"]
        assert PAYLOAD in hit["body"]

    async def test_a_plain_path_is_read_on_the_remote_host(self, tmp_path: Path) -> None:
        session = _folders(tmp_path)
        on_host = tmp_path / "on-host.bin"
        on_host.write_bytes(b"read where the worker runs")
        with _target() as target:
            await _run_http(
                _http(f"{target.base}/store", body_mode="file", file_source=str(on_host)),
                session,
            )
            [hit] = target.hits

        assert hit["body"] == b"read where the worker runs"

    async def test_a_missing_wave_side_file_fails_the_block_naming_it(self, tmp_path: Path) -> None:
        session = _folders(tmp_path)
        message = (
            f"Remote Execution failed on host '{HOST}': File not found: testdata://missing.bin"
        )
        with _target() as target:
            block = _http(
                f"{target.base}/store",
                body_mode="file",
                file_source="testdata://missing.bin",
            )
            with pytest.raises(RuntimeError, match=exact(message)):
                await _run_http(block, session)
            hits = target.hits

        assert hits == []


class TestTheRemoteOutputsAreBound:
    async def test_size_and_sha256_of_a_download_reach_the_variables(self, tmp_path: Path) -> None:
        session = _folders(tmp_path)
        landed = tmp_path / "landed.bin"
        with _target() as target:
            variables = await _run_http(
                _http(
                    f"{target.base}/bytes/300",
                    method="GET",
                    response_mode="file",
                    file_path=str(landed),
                ),
                session,
            )

        assert landed.read_bytes() == b"a" * 300
        assert variables["got_size"] == 300
        assert variables["got_sha"] == hashlib.sha256(b"a" * 300).hexdigest()
        assert variables["got_body"] == str(landed)

    async def test_max_size_truncates_and_the_warning_reaches_the_console(
        self, tmp_path: Path
    ) -> None:
        session = _folders(tmp_path)
        with _target() as target:
            variables = await _run_http(
                _http(f"{target.base}/bytes/100", method="GET", max_size=10), session
            )

        assert variables["got_body"] == "a" * 10
        assert variables["got_size"] == 10
        console = [
            (str(entry["level"]), str(entry["message"]))
            for entry in log_streaming_service.get_logs(session["session_id"])
        ]
        assert ("WARN", "Response size exceeded 10 B - truncated") in console


class TestAResponseFileOnTheRemoteHost:
    async def test_an_artifact_path_fails_at_run_time(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        session = _folders(tmp_path)
        monkeypatch.chdir(tmp_path)
        message = (
            f"Remote Execution failed on host '{HOST}': artifact:// paths are not available "
            "on the remote host - use an absolute or relative path on the remote host"
        )
        with _target() as target:
            block = _http(
                f"{target.base}/bytes/5",
                method="GET",
                response_mode="file",
                file_path="artifact://out.bin",
            )
            with pytest.raises(RuntimeError, match=exact(message)):
                await _run_http(block, session)

        assert not (tmp_path / "artifacts" / "out.bin").exists()


_MASK = "********"
_COOKIE = "sid=c00kie-canary-51"


class _CredentialHandler(_Handler):
    """Records the headers it gets and sets a cookie on every answer, a redirect's included."""

    def _handle(self) -> None:
        server: Any = self.server
        server.hits.append({"path": self.path, "headers": dict(self.headers.items())})
        cookie = {"Set-Cookie": _COOKIE}
        if self.path == "/moved":
            self._reply(302, b"", {"Location": "/flaky", **cookie})
        elif self.path == "/flaky":
            failed = sum(1 for hit in server.hits if hit["path"] == "/flaky") == 1
            self._reply(503 if failed else 200, b"answer", cookie)
        else:
            self._reply(200, b"answer", cookie)

    do_GET = _handle  # noqa: N815 - http.server contract


def _credential_target() -> _Target:
    server = _Target()
    server.RequestHandlerClass = _CredentialHandler
    return server


async def _trace_of(
    values: dict[str, Any], session: dict[str, Any], unmasked: list[str] | None = None
) -> dict[str, Any]:
    """The Trace output of one HTTP Block run in a Remote Execution body."""
    body = _node("body-1", "http-client", values, [], {"trace": "got_trace"})
    body["data"]["config"]["unmasked_secret_fields"] = unmasked or []
    node_map = {
        "rex-1": _node("rex-1", "remote-execution", {"session_id": HOST_SESSION}, []),
        "body-1": body,
    }
    worker = MagicMock()
    worker.host = HOST
    variables: dict[str, Any] = {}
    with (
        patch.object(_remote_exec, "open_worker", AsyncMock(return_value=worker)),
        patch.object(_remote_exec, "run_on_worker", _bundle_worker),
        patch.object(_remote_exec, "close_worker", AsyncMock()),
    ):
        await _remote_exec.execute_remote_container(
            "rex-1",
            {"rex-1": [("body-1", "body")]},
            node_map,
            variables,
            session,
            session["session_id"],
            set(),
            [],
            None,
        )
    trace: dict[str, Any] = variables["got_trace"]
    return trace


def _hop_values(trace: dict[str, Any], side: str, name: str) -> list[str]:
    """One header's value on each hop, in order; ``side`` is request or response."""
    return [
        value
        for hop in trace["hops"]
        for header, value in hop[side]["headers"]
        if header.lower() == name.lower()
    ]


def _console(session: dict[str, Any]) -> str:
    entries = log_streaming_service.get_logs(session["session_id"])
    return "\n".join(str(entry["message"]) for entry in entries)


_BASIC = "Basic " + base64.b64encode(b"svc:p4ss-canary-77").decode()


class TestCredentialHeadersInTheTrace:
    """Masked by name on every hop as on the WAVE host; the request sends the real value."""

    @pytest.mark.parametrize(
        ("values", "header", "sent"),
        [
            pytest.param(
                {
                    "auth_enabled": True,
                    "auth_mode": "basic",
                    "auth_username": "svc",
                    "auth_password": "p4ss-canary-77",
                },
                "Authorization",
                _BASIC,
                id="basic",
            ),
            pytest.param(
                {"auth_enabled": True, "auth_mode": "bearer", "auth_token": "t0ken-canary-78"},
                "Authorization",
                "Bearer t0ken-canary-78",
                id="bearer",
            ),
            pytest.param(
                {
                    "auth_enabled": True,
                    "auth_mode": "api_key",
                    "auth_header_name": "X-API-Key",
                    "auth_key": "k3y-canary-79",
                },
                "X-API-Key",
                "k3y-canary-79",
                id="api-key",
            ),
            pytest.param(
                {"headers": {"authorization": _BASIC}}, "Authorization", _BASIC, id="typed-by-hand"
            ),
        ],
    )
    async def test_the_header_is_masked_and_still_sent(
        self, values: dict[str, Any], header: str, sent: str
    ) -> None:
        session = _session()
        with _target(_credential_target()) as target:
            trace = await _trace_of(_http(f"{target.base}/one", method="GET", **values), session)
            [hit] = target.hits

        received = {name.lower(): value for name, value in hit["headers"].items()}
        assert received[header.lower()] == sent
        assert _hop_values(trace, "request", header) == [_MASK]
        console = _console(session)
        assert '"trace"' in console
        assert sent not in console
        assert sent in session["secret_registry"].scan_values()

    async def test_every_redirect_and_retry_is_masked_both_ways(self) -> None:
        session = _session()
        with _target(_credential_target()) as target:
            trace = await _trace_of(
                _http(
                    f"{target.base}/moved",
                    method="GET",
                    headers={"Authorization": _BASIC},
                    retry_count=1,
                    retry_delay=0.01,
                ),
                session,
            )
            paths = [hit["path"] for hit in target.hits]
            received = [hit["headers"].get("Authorization") for hit in target.hits]

        assert paths == ["/moved", "/flaky", "/moved", "/flaky"]
        assert received == [_BASIC] * 4
        assert [hop["kind"] for hop in trace["hops"]] == ["redirect", "retry", "redirect", "final"]
        assert _hop_values(trace, "request", "Authorization") == [_MASK] * 4
        assert _hop_values(trace, "response", "Set-Cookie") == [_MASK] * 4
        console = _console(session)
        assert _BASIC not in console
        assert _COOKIE not in console

    async def test_a_field_the_block_reveals_stays_readable(self) -> None:
        session = _session()
        with _target(_credential_target()) as target:
            trace = await _trace_of(
                _http(
                    f"{target.base}/one",
                    method="GET",
                    headers={"Authorization": _BASIC, "X-Api-Key": "k3y-canary-80"},
                ),
                session,
                unmasked=["x-api-key"],
            )

        assert _hop_values(trace, "request", "Authorization") == [_MASK]
        assert _hop_values(trace, "request", "X-Api-Key") == ["k3y-canary-80"]
        outputs = next(line for line in _console(session).splitlines() if '"trace"' in line)
        assert "k3y-canary-80" in outputs
        assert _BASIC not in outputs

    async def test_revealing_the_password_reveals_the_header_made_from_it(self) -> None:
        basic = {
            "auth_enabled": True,
            "auth_mode": "basic",
            "auth_username": "svc",
            "auth_password": "p4ss-canary-77",
        }
        with _target(_credential_target()) as target:
            block = _http(f"{target.base}/one", method="GET", **basic)
            hidden = await _trace_of(block, _session())
            shown = await _trace_of(block, _session(), unmasked=["auth_password"])

        assert _hop_values(hidden, "request", "Authorization") == [_MASK]
        assert _hop_values(shown, "request", "Authorization") == [_BASIC]
