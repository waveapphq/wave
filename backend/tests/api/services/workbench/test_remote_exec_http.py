"""An HTTP Block inside a Remote Execution body (REQ-3.4.1.4, HTTP-11, HTTP-12)."""

import hashlib
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from tests.api.services.workbench.test_remote_exec_path_schemes import _run_body, _session
from tests.core.remote_exec.test_bundle_http import _target
from wavecore.api.services import log_streaming_service
from wavecore.api.services.workbench import _common as wb_common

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
            with pytest.raises(RuntimeError, match=exact(message)):
                await _run_http(
                    _http(
                        f"{target.base}/store",
                        body_mode="file",
                        file_source="testdata://missing.bin",
                    ),
                    session,
                )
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
            with pytest.raises(RuntimeError, match=exact(message)):
                await _run_http(
                    _http(
                        f"{target.base}/bytes/5",
                        method="GET",
                        response_mode="file",
                        file_path="artifact://out.bin",
                    ),
                    session,
                )

        assert not (tmp_path / "artifacts" / "out.bin").exists()
