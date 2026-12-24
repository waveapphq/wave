"""The TLS rows of SQL, HTTP and OpenSearch take a path, testdata:// or artifact:// (REQ-4.5.16)."""

import re
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest

from tests.api.services.workbench.test_remote_exec_path_schemes import _run_body, _session
from tests.connectivity.opensearch.fakes import enqueue_json, field_caps_answer, os_mtls
from tests.connectivity.sql.fakes import FakeConnection
from tests.plugins.http.conftest import (
    RecordingHTTPServer,
    TLSMaterial,
    mtls_server,
    tls_material,
)
from tests.plugins.opensearch.conftest import os_context, served
from tests.plugins.sql_client.conftest import sql_context, sql_params, use_fake
from wavecore.connectivity.tls_context import read_files
from wavecore.core.plugin_registry import clear_registry, register_plugin
from wavecore.plugins.http_client import HTTPClientPlugin
from wavecore.plugins.opensearch import OpenSearchPlugin
from wavecore.plugins.sql_client import SQLClientPlugin

__all__ = ["mtls_server", "os_mtls", "tls_material", "use_fake"]

ROWS = {"ca_cert": "ca.pem", "client_cert": "client-cert.pem", "client_key": "client-key.pem"}
SCHEMES = ["testdata://", "artifact://"]
PLUGINS = [
    pytest.param(SQLClientPlugin, id="sql"),
    pytest.param(HTTPClientPlugin, id="http"),
    pytest.param(OpenSearchPlugin, id="opensearch"),
]
REMOTE_REFUSAL = (
    "{scheme} paths are not available on the remote host - "
    "use an absolute or relative path on the remote host"
)


@pytest.fixture
def folders(tls_material: TLSMaterial, tmp_path: Path) -> dict[str, Any]:
    """The run's artifacts and Test Data folders, each holding the three PEM files."""
    source = Path(tls_material.ca_cert_path).parent
    for name in ("artifacts", "testdata"):
        folder = tmp_path / name / "certs"
        folder.mkdir(parents=True)
        for file in ROWS.values():
            text = (source / file).read_text(encoding="utf-8")
            (folder / file).write_text(text, encoding="utf-8")
    return {
        "artifacts_dir": str(tmp_path / "artifacts"),
        "testdata_dirs": [str(tmp_path / "testdata")],
    }


def _paths(material: TLSMaterial) -> dict[str, str]:
    folder = Path(material.ca_cert_path).parent
    return {row: str(folder / file) for row, file in ROWS.items()}


def _pem(material: TLSMaterial) -> list[str]:
    return [Path(path).read_text(encoding="utf-8") for path in _paths(material).values()]


@pytest.mark.parametrize("scheme", SCHEMES)
@pytest.mark.parametrize("row", ROWS)
class TestOneRowAsAWaveFile:
    """The named row holds a scheme reference; the other two hold plain paths."""

    async def test_an_http_request_completes_the_handshake(
        self,
        mtls_server: RecordingHTTPServer,  # noqa: F811
        tls_material: TLSMaterial,  # noqa: F811
        folders: dict[str, Any],
        row: str,
        scheme: str,
    ) -> None:
        mtls_server.enqueue(body=b"mutually-authenticated")
        rows = {**_paths(tls_material), row: f"{scheme}certs/{ROWS[row]}"}
        params = {"method": "GET", "url": f"{mtls_server.base_url}/secure", **rows}

        result = await HTTPClientPlugin().execute(
            {"parameters": params, "variables": {}, "logger": None, **folders}
        )

        assert result["body"] == "mutually-authenticated"

    async def test_an_opensearch_search_completes_the_handshake(
        self,
        os_mtls: RecordingHTTPServer,  # noqa: F811
        tls_material: TLSMaterial,  # noqa: F811
        folders: dict[str, Any],
        row: str,
        scheme: str,
    ) -> None:
        enqueue_json(os_mtls, field_caps_answer({}, []))
        rows = {**_paths(tls_material), row: f"{scheme}certs/{ROWS[row]}"}

        result = await OpenSearchPlugin().execute(os_context(served(os_mtls, **rows), **folders))

        assert (result["success"], result["error"]) == (True, "")
        assert len(os_mtls.requests) == 1

    async def test_a_sql_connection_gets_the_text_of_the_file(
        self,
        use_fake: Callable[..., Any],  # noqa: F811
        tls_material: TLSMaterial,  # noqa: F811
        folders: dict[str, Any],
        row: str,
        scheme: str,
    ) -> None:
        fake = use_fake("postgresql", FakeConnection())
        loaded: list[list[str | None]] = []
        connect = fake.connect

        def _connect(rows: dict[str, Any], connect_timeout: int) -> Any:
            loaded.append(list(read_files(rows)))
            return connect(rows, connect_timeout)

        fake.connect = _connect
        rows = {**_paths(tls_material), row: f"{scheme}certs/{ROWS[row]}"}
        params = sql_params(tls=True, on_error="record", **rows)

        result = await SQLClientPlugin().execute(sql_context(params, **folders))

        assert loaded == [_pem(tls_material)], result["error"]


@pytest.mark.parametrize("scheme", SCHEMES)
@pytest.mark.parametrize("row", ROWS)
class TestAFileThatIsNotThere:
    """The failure names the reference as the Block wrote it, as other file rows do."""

    def _message(self, scheme: str) -> str:
        return rf"not found: {re.escape(scheme)}certs/missing\.pem"

    async def test_http(
        self,
        mtls_server: RecordingHTTPServer,  # noqa: F811
        tls_material: TLSMaterial,  # noqa: F811
        folders: dict[str, Any],
        row: str,
        scheme: str,
    ) -> None:
        rows = {**_paths(tls_material), row: f"{scheme}certs/missing.pem"}
        params = {"method": "GET", "url": mtls_server.base_url, **rows}

        with pytest.raises(Exception, match=self._message(scheme)):
            await HTTPClientPlugin().execute(
                {"parameters": params, "variables": {}, "logger": None, **folders}
            )

        assert mtls_server.requests == []

    async def test_opensearch(
        self,
        os_mtls: RecordingHTTPServer,  # noqa: F811
        tls_material: TLSMaterial,  # noqa: F811
        folders: dict[str, Any],
        row: str,
        scheme: str,
    ) -> None:
        rows = {**_paths(tls_material), row: f"{scheme}certs/missing.pem"}

        with pytest.raises(ValueError, match=self._message(scheme)):
            await OpenSearchPlugin().execute(os_context(served(os_mtls, **rows), **folders))

        assert os_mtls.requests == []

    async def test_sql(
        self,
        tls_material: TLSMaterial,  # noqa: F811
        folders: dict[str, Any],
        row: str,
        scheme: str,
    ) -> None:
        rows = {**_paths(tls_material), row: f"{scheme}certs/missing.pem"}
        params = sql_params(host="127.0.0.1", port=1, tls=True, connect_timeout=1, **rows)

        with pytest.raises(ValueError, match=self._message(scheme)):
            await SQLClientPlugin().execute(sql_context(params, **folders))


@pytest.mark.parametrize("plugin", PLUGINS)
@pytest.mark.parametrize("row", ROWS)
def test_the_row_says_which_forms_it_takes(plugin: Callable[[], Any], row: str) -> None:
    declared = {param["name"]: param for param in plugin().metadata["parameters"]}

    assert all(scheme in declared[row]["description"] for scheme in SCHEMES)


BODIES = {
    "http-client": {"method": "GET", "url": "https://127.0.0.1:1/"},
    "opensearch": {"url": "https://127.0.0.1:1", "index": "logs-*"},
    "sql-client": {
        "database_type": "postgresql",
        "host": "127.0.0.1",
        "port": 1,
        "database": "wave",
        "username": "wave",
        "sql": "SELECT 1",
        "tls": True,
        "connect_timeout": 1,
    },
}


class TestInsideRemoteExecution:
    """A remote host has neither folder, so each row refuses the reference (REQ-4.5.16)."""

    @pytest.fixture(autouse=True)
    def _registered_plugins(self) -> Iterator[None]:
        from wavecore.controls.registry import _registry, register_all_core_controls

        _registry.clear()
        register_all_core_controls(_registry)
        clear_registry()
        for plugin in (HTTPClientPlugin, OpenSearchPlugin, SQLClientPlugin):
            register_plugin(plugin())
        yield
        clear_registry()

    @pytest.mark.parametrize("scheme", SCHEMES)
    @pytest.mark.parametrize("row", ROWS)
    @pytest.mark.parametrize("element_type", BODIES)
    async def test_the_reference_is_refused(
        self,
        tls_material: TLSMaterial,  # noqa: F811
        folders: dict[str, Any],
        monkeypatch: pytest.MonkeyPatch,
        element_type: str,
        row: str,
        scheme: str,
    ) -> None:
        from wavecore.api.services.workbench import remote_exec

        async def _no_wheels(*_args: Any) -> None:
            return None

        monkeypatch.setattr(remote_exec, "push_wheels", _no_wheels)
        monkeypatch.setattr(remote_exec, "select_tls_wheels", lambda _probe: [])
        rows = {**_paths(tls_material), row: f"{scheme}certs/{ROWS[row]}"}
        session = _session(
            testdata=Path(folders["testdata_dirs"][0]), artifacts=Path(folders["artifacts_dir"])
        )

        with pytest.raises(RuntimeError) as refused:
            await _run_body(
                {**BODIES[element_type], **rows},
                [],
                {},
                element_type=element_type,
                session=session,
            )

        assert REMOTE_REFUSAL.format(scheme=scheme) in str(refused.value)
