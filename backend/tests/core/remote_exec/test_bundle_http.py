"""The remote HTTP Block runs the shared HTTP core (REQ-3.4.1.4, REQ-3.4.3.9)."""

import base64
import hashlib
import inspect
import json
import ssl
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from unittest.mock import Mock

import pytest

import wavecore
from tests.connectivity._proxy_servers import Proxy
from tests.core.remote_exec._vendorability import (
    import_sites,
    is_stdlib,
    parses_at_the_floor,
    post_floor_names,
)
from tests.core.remote_exec.test_bundle import (
    _IMPORT_PROBE,
    _TUNNEL_TARGET,
    _behind_a_proxy,
    _carried,
    _module_source,
    _run_bundle,
    _run_bundle_lines,
)
from tests.plugins.http import tls_material
from wavecore.core.remote_exec import bundle as bundle_module
from wavecore.core.remote_exec.bundle import _vendored_sources, build_bundle
from wavecore.plugins import http_client
from wavecore.plugins.http_client import HTTPClientPlugin

_HTTP_CORE = "wavecore.plugins._http_core"
_MIB = 1048576
_DOWNLOAD = b"\x00\x01report-bytes\xff" * 64
_SLOW_S = 0.05
_PROXY_VARIABLES = [
    name
    for variable in ("HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY")
    for name in (variable, variable.lower())
]


class _Handler(BaseHTTPRequestHandler):
    """A target whose path picks the answer; every request is recorded on the server."""

    protocol_version = "HTTP/1.1"

    def _reply(self, status: int, body: bytes, headers: dict[str, str] | None = None) -> None:
        self.send_response(status)
        for name, value in {"Content-Type": "text/plain", **(headers or {})}.items():
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _slow_reply(self, body: bytes) -> None:
        # The headers wait, then the body waits again, so each span has a floor.
        time.sleep(_SLOW_S)
        self.send_response(200)
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.flush()
        time.sleep(_SLOW_S)
        self.wfile.write(body)

    def _handle(self) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else b""
        server: Any = self.server
        server.hits.append(
            {
                "method": self.command,
                "path": self.path,
                "content_type": self.headers.get("Content-Type", ""),
                "body": body,
            }
        )
        parts = self.path.strip("/").split("/")
        if parts[0] == "bytes":
            self._reply(200, b"a" * int(parts[1]))
        elif parts[0] == "flaky":
            failed = sum(1 for hit in server.hits if hit["path"] == self.path) == 1
            self._reply(503 if failed else 200, b"busy" if failed else b"ready")
        elif parts[0] == "redirect":
            left = int(parts[1])
            if left == 0:
                self._reply(200, b"arrived")
            else:
                self._reply(302, b"", {"Location": f"/redirect/{left - 1}"})
        elif parts[0] == "slow":
            self._slow_reply(b"late")
        elif parts[0] == "download":
            disposition = {"Content-Disposition": 'attachment; filename="report.bin"'}
            self._reply(200, _DOWNLOAD, {"Content-Type": "application/octet-stream", **disposition})
        else:
            self._reply(200, b"stored")

    do_GET = _handle  # noqa: N815 - http.server contract
    do_POST = _handle  # noqa: N815
    do_PUT = _handle  # noqa: N815

    def log_message(self, *args: Any) -> None:
        """Silence the test server."""


class _Target(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self) -> None:
        super().__init__(("127.0.0.1", 0), _Handler)
        self.hits: list[dict[str, Any]] = []

    @property
    def base(self) -> str:
        return f"http://127.0.0.1:{self.server_address[1]}"


class _TlsTarget(_Target):
    """The same target over TLS, certified for 127.0.0.1 by its own CA."""

    def __init__(self, tmp_path: Path) -> None:
        super().__init__()
        root = tls_material.make_credential("Timing Root", is_ca=True)
        leaf = tls_material.make_credential("127.0.0.1", issuer=root, san_ips=["127.0.0.1"])
        cert_path, key_path = tmp_path / "timing-cert.pem", tmp_path / "timing-key.pem"
        cert_path.write_text(leaf.cert_pem)
        key_path.write_text(leaf.key_pem)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(str(cert_path), str(key_path))
        self.socket = context.wrap_socket(self.socket, server_side=True)
        self.ca_pem = root.cert_pem

    @property
    def base(self) -> str:
        return f"https://127.0.0.1:{self.server_address[1]}"


@contextmanager
def _target(server: _Target | None = None) -> Iterator[_Target]:
    server = server or _Target()
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01})
    thread.daemon = True
    thread.start()
    try:
        yield server
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


@pytest.fixture(autouse=True)
def _no_proxy_variables(monkeypatch: pytest.MonkeyPatch) -> None:
    """Both the worker and the WAVE-side plugin start with no proxy variable set."""
    for name in _PROXY_VARIABLES:
        monkeypatch.delenv(name, raising=False)


def _params(url: str, **params: Any) -> dict[str, Any]:
    return {"method": "GET", "url": url, "timeout": 5, "proxy_mode": "off", **params}


def _remote(params: dict[str, Any]) -> dict[str, Any]:
    """The worker's whole answer for one HTTP request on a bare interpreter."""
    return _run_bundle(
        {"plugin_id": "http-client", "params": params, "variables": {}}, isolated=True
    )


def _passed(params: dict[str, Any]) -> dict[str, Any]:
    response = _remote(params)
    assert response["status"] == "passed", response["error"]
    value: dict[str, Any] = response["return_value"]
    return value


async def _on_wave(params: dict[str, Any]) -> dict[str, Any]:
    """The same Block run by the WAVE-side plugin."""
    context = {"parameters": params, "logger": Mock(), "variables": {}}
    return await HTTPClientPlugin().execute(context)


def _hop_summary(trace: dict[str, Any]) -> list[tuple[str, str, str, int]]:
    return [
        (hop["kind"], hop["request"]["method"], hop["request"]["url"], hop["response"]["status"])
        for hop in trace["hops"]
    ]


class TestTheWorkerCarriesTheSharedHttpCore:
    """The core rides the payload verbatim and runs on a bare host interpreter."""

    def test_the_core_is_keyed_by_its_full_dotted_name(self) -> None:
        assert f"'{_HTTP_CORE}'".encode() in build_bundle("http-client")

    def test_the_core_rides_as_its_source_on_disk(self) -> None:
        sources = _vendored_sources()

        assert sources.get(_HTTP_CORE) == _module_source(_HTTP_CORE)

    def test_the_core_parses_at_the_interpreter_floor(self) -> None:
        source = _module_source(_HTTP_CORE)

        assert parses_at_the_floor(source)
        assert post_floor_names(source) == set()

    def test_every_unguarded_import_of_the_core_is_stdlib_or_carried(self) -> None:
        relative = Path(*_HTTP_CORE.split(".")[1:]).with_suffix(".py")
        path = Path(str(wavecore.__file__)).parent / relative
        sources = _vendored_sources()

        outside = [
            sorted(site.names)
            for site in import_sites(_HTTP_CORE, path)
            if not site.guards and not (is_stdlib(site.names) or _carried(site.names, sources))
        ]

        assert outside == []

    def test_the_core_imports_without_host_site_packages(self) -> None:
        responses = _run_bundle_lines(
            [{"plugin_id": "import-probe", "params": {"modules": [_HTTP_CORE]}}],
            isolated=True,
            source_patch=_IMPORT_PROBE,
        )

        assert responses[0]["status"] == "passed", responses[0]["error"]
        assert responses[0]["return_value"] == [_HTTP_CORE]

    def test_the_wave_side_plugin_calls_the_same_core(self) -> None:
        assert "_http_core" in inspect.getsource(http_client)

    def test_the_module_docstring_names_the_http_core(self) -> None:
        assert _HTTP_CORE in (bundle_module.__doc__ or "")


class TestMaxSizeOnTheRemoteHost:
    def test_a_body_over_max_size_is_truncated_with_the_warning(self) -> None:
        with _target() as target:
            response = _remote(_params(f"{target.base}/bytes/100", max_size=10))

        assert response["status"] == "passed", response["error"]
        assert response["return_value"]["body"] == "a" * 10
        assert response["return_value"]["size"] == 10
        assert {"level": "WARN", "message": "Response size exceeded 10 B - truncated"} in response[
            "logs"
        ]

    def test_an_empty_max_size_caps_a_body_at_one_mebibyte(self) -> None:
        with _target() as target:
            response = _remote(_params(f"{target.base}/bytes/{_MIB + 5}"))

        assert response["status"] == "passed", response["error"]
        assert len(response["return_value"]["body"]) == _MIB
        assert {
            "level": "WARN",
            "message": "Response size exceeded 1.0 MB - truncated",
        } in response["logs"]

    async def test_the_truncated_outputs_match_a_wave_run(self) -> None:
        with _target() as target:
            params = _params(f"{target.base}/bytes/2048", max_size=1500)
            remote = _passed(params)
            wave = await _on_wave(params)

        assert (remote["body"], remote["size"], remote["sha256"]) == (
            wave["body"],
            wave["size"],
            wave["sha256"],
        )


class TestRetriesOnTheRemoteHost:
    def test_a_retryable_status_is_retried_with_the_warning(self) -> None:
        with _target() as target:
            response = _remote(_params(f"{target.base}/flaky", retry_count=1, retry_delay=0.01))
            hits = len(target.hits)

        assert response["status"] == "passed", response["error"]
        assert response["return_value"]["status_code"] == 200
        assert hits == 2
        assert {
            "level": "WARN",
            "message": "Retryable status code 503, retrying (1/1)",
        } in response["logs"]

    def test_the_trace_marks_the_retried_attempt(self) -> None:
        with _target() as target:
            value = _passed(_params(f"{target.base}/flaky", retry_count=2, retry_delay=0.01))

        assert [hop["kind"] for hop in value["trace"]["hops"]] == ["retry", "final"]

    def test_a_status_outside_the_retryable_codes_is_not_retried(self) -> None:
        with _target() as target:
            value = _passed(
                _params(
                    f"{target.base}/flaky",
                    retry_count=2,
                    retry_delay=0.01,
                    retryable_status_codes=["502"],
                )
            )
            hits = len(target.hits)

        assert value["status_code"] == 503
        assert hits == 1

    def test_a_refused_connection_is_retried_then_fails(self) -> None:
        with _target() as target:
            url = f"{target.base}/bytes/1"
        response = _remote(_params(url, retry_count=1, retry_delay=0.01))

        assert response["status"] == "failed"
        warnings = [entry["message"] for entry in response["logs"] if entry["level"] == "WARN"]
        assert len(warnings) == 1
        assert warnings[0].startswith("Request failed: ")
        assert warnings[0].endswith(", retrying (1/1)")


class TestMaxRedirectsOnTheRemoteHost:
    def test_redirects_up_to_max_redirects_are_followed(self) -> None:
        with _target() as target:
            value = _passed(_params(f"{target.base}/redirect/2", max_redirects=2))

            assert value["final_url"] == f"{target.base}/redirect/0"
        assert value["body"] == "arrived"
        assert [hop["kind"] for hop in value["trace"]["hops"]] == ["redirect", "redirect", "final"]

    async def test_one_redirect_past_max_redirects_fails_as_on_wave(self) -> None:
        with _target() as target:
            params = _params(f"{target.base}/redirect/5", max_redirects=2)
            response = _remote(params)
            remote_hits = len(target.hits)
            with pytest.raises(Exception) as wave:
                await _on_wave(params)
            wave_hits = len(target.hits) - remote_hits

        assert response["status"] == "failed"
        assert remote_hits == wave_hits
        assert response["error"] == str(wave.value)


class TestBodyModesOnTheRemoteHost:
    def test_a_form_body_is_sent_url_encoded(self) -> None:
        with _target() as target:
            _passed(
                _params(
                    f"{target.base}/store",
                    method="POST",
                    body_mode="form",
                    form_fields={"a": "1", "b": "x y"},
                )
            )
            [hit] = target.hits

        assert hit["body"] == b"a=1&b=x+y"
        assert hit["content_type"] == "application/x-www-form-urlencoded"

    def test_a_file_body_from_a_host_path_is_sent_whole(self, tmp_path: Path) -> None:
        source = tmp_path / "payload.json"
        source.write_bytes(b'{"order": 7}')
        with _target() as target:
            value = _passed(
                _params(
                    f"{target.base}/store",
                    method="PUT",
                    body_mode="file",
                    file_source=str(source),
                )
            )
            [hit] = target.hits

        assert hit["body"] == b'{"order": 7}'
        assert hit["content_type"] == "application/json"
        assert value["trace"]["sizes"]["request_body"] == len(b'{"order": 7}')

    def test_a_multipart_body_carries_its_text_and_file_parts(self, tmp_path: Path) -> None:
        source = tmp_path / "doc.bin"
        source.write_bytes(b"\x00binary-part\xff")
        parts = [
            {"kind": "text", "name": "note", "value": "hello"},
            {"kind": "file", "name": "doc", "source": str(source)},
        ]
        with _target() as target:
            _passed(
                _params(f"{target.base}/store", method="POST", body_mode="multipart", parts=parts)
            )
            [hit] = target.hits

        assert hit["content_type"].startswith("multipart/form-data; boundary=")
        assert b'name="note"' in hit["body"]
        assert b"hello" in hit["body"]
        assert b'name="doc"; filename="doc.bin"' in hit["body"]
        assert b"\x00binary-part\xff" in hit["body"]

    async def test_every_body_mode_reaches_the_target_as_a_wave_run_sends_it(
        self, tmp_path: Path
    ) -> None:
        source = tmp_path / "payload.txt"
        source.write_bytes(b"line one\nline two\n")
        bodies = [
            {"body_mode": "form", "form_fields": {"k": "v&w"}},
            {"body_mode": "file", "file_source": str(source)},
            {"body_mode": "text", "body": "plain text"},
        ]
        with _target() as target:
            for body in bodies:
                params = _params(f"{target.base}/store", method="POST", **body)
                _passed(params)
                await _on_wave(params)
            sent = [(hit["body"], hit["content_type"]) for hit in target.hits]

        assert sent[0::2] == sent[1::2]


class TestFileResponseOnTheRemoteHost:
    def test_a_file_path_on_the_host_receives_the_download(self, tmp_path: Path) -> None:
        target_file = tmp_path / "out" / "report.bin"
        target_file.parent.mkdir()
        with _target() as target:
            value = _passed(
                _params(f"{target.base}/download", response_mode="file", file_path=str(target_file))
            )

        assert target_file.read_bytes() == _DOWNLOAD
        assert value["body"] == str(target_file)
        assert value["size"] == len(_DOWNLOAD)
        assert value["sha256"] == hashlib.sha256(_DOWNLOAD).hexdigest()

    def test_an_empty_file_path_names_the_file_in_the_home_folder(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        home, elsewhere = tmp_path / "home", tmp_path / "elsewhere"
        home.mkdir()
        elsewhere.mkdir()
        monkeypatch.setenv("HOME", str(home))
        monkeypatch.chdir(elsewhere)
        with _target() as target:
            value = _passed(_params(f"{target.base}/download", response_mode="file"))

        assert (home / "report.bin").read_bytes() == _DOWNLOAD
        assert list(elsewhere.iterdir()) == []
        assert value["size"] == len(_DOWNLOAD)

    def test_file_mode_has_no_default_size_cap(self, tmp_path: Path) -> None:
        target_file = tmp_path / "big.bin"
        with _target() as target:
            value = _passed(
                _params(
                    f"{target.base}/bytes/{_MIB + 10}",
                    response_mode="file",
                    file_path=str(target_file),
                )
            )

        assert target_file.stat().st_size == _MIB + 10
        assert value["size"] == _MIB + 10

    def test_max_size_caps_the_download(self, tmp_path: Path) -> None:
        target_file = tmp_path / "capped.bin"
        with _target() as target:
            value = _passed(
                _params(
                    f"{target.base}/download",
                    response_mode="file",
                    file_path=str(target_file),
                    max_size=16,
                )
            )

        assert target_file.read_bytes() == _DOWNLOAD[:16]
        assert value["sha256"] == hashlib.sha256(_DOWNLOAD[:16]).hexdigest()


class TestTheRemoteOutputs:
    def test_size_sha256_and_trace_are_set_on_a_body_response(self) -> None:
        with _target() as target:
            url = f"{target.base}/bytes/12"
            value = _passed(_params(url))

        assert value["size"] == 12
        assert value["sha256"] == ""
        assert _hop_summary(value["trace"]) == [("final", "GET", url, 200)]
        assert value["trace"]["sizes"] == {"request_body": 0, "response": 12}

    async def test_the_outputs_match_a_wave_run_of_the_same_block(self) -> None:
        with _target() as target:
            params = _params(f"{target.base}/redirect/1", max_redirects=3)
            remote = _passed(params)
            wave = await _on_wave(params)

        keys = ("status_code", "body", "final_url", "size", "sha256")
        assert {key: remote[key] for key in keys} == {key: wave[key] for key in keys}
        assert _hop_summary(remote["trace"]) == _hop_summary(wave["trace"])
        assert remote["trace"]["sizes"] == wave["trace"]["sizes"]

    def test_a_binary_body_is_base64_as_on_wave(self) -> None:
        with _target() as target:
            value = _passed(_params(f"{target.base}/download"))

        assert base64.b64decode(value["body"]) == _DOWNLOAD
        assert value["size"] == len(_DOWNLOAD)


class TestTheRemoteHostsProxyCarriesTheSharedCore:
    """REQ-3.4.3.9: the core's request follows the remote host's own proxy variables."""

    def test_an_https_request_through_https_proxy_runs_the_core(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        url = f"https://{_TUNNEL_TARGET}:8443/health"
        with _behind_a_proxy(tmp_path) as (proxy, ca_pem):
            monkeypatch.setenv("HTTPS_PROXY", proxy.url)
            response = _remote(_params(url, ca_cert=ca_pem, proxy_mode="wave-setting", max_size=4))

        assert [(request.method, request.target) for request in proxy.requests] == [
            ("CONNECT", f"{_TUNNEL_TARGET}:8443")
        ]
        assert response["status"] == "passed", response["error"]
        assert response["return_value"]["body"] == '{"ok'
        assert response["return_value"]["size"] == 4
        assert _hop_summary(response["return_value"]["trace"]) == [("final", "GET", url, 200)]

    def test_an_http_request_through_http_proxy_runs_the_core(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        url = f"http://{_TUNNEL_TARGET}:8080/bytes/40"
        with _target() as target, Proxy(upstream=("127.0.0.1", target.server_address[1])) as proxy:
            monkeypatch.setenv("HTTP_PROXY", proxy.url)
            response = _remote(_params(url, max_size=8))

        assert [(request.method, request.target) for request in proxy.requests] == [("GET", url)]
        assert response["status"] == "passed", response["error"]
        assert response["return_value"]["body"] == "a" * 8
        assert _hop_summary(response["return_value"]["trace"]) == [("final", "GET", url, 200)]

    def test_a_retry_goes_through_the_proxy_again(self, monkeypatch: pytest.MonkeyPatch) -> None:
        url = f"http://{_TUNNEL_TARGET}:8080/flaky"
        with _target() as target, Proxy(upstream=("127.0.0.1", target.server_address[1])) as proxy:
            monkeypatch.setenv("HTTP_PROXY", proxy.url)
            response = _remote(_params(url, retry_count=1, retry_delay=0.01))

        assert [(request.method, request.target) for request in proxy.requests] == [
            ("GET", url),
            ("GET", url),
        ]
        assert response["return_value"]["status_code"] == 200
        assert json.dumps(response["logs"]).lower().count("proxy") == 0


class TestTheRemoteTraceTiming:
    """REQ-3.4.1.4: the remote trace times the wire against a real server, as WAVE does."""

    @pytest.mark.parametrize("https", [False, True], ids=["http", "https"])
    async def test_connect_first_byte_and_download_are_timed(
        self, https: bool, tmp_path: Path
    ) -> None:
        server = _TlsTarget(tmp_path) if https else _Target()
        extra = {"ca_cert": server.ca_pem} if isinstance(server, _TlsTarget) else {}
        with _target(server) as target:
            params = _params(f"{target.base}/slow", **extra)
            remote = _passed(params)["trace"]["timing"]
            wave = (await _on_wave(params))["trace"]["timing"]

        for timing in (remote, wave):
            assert timing["connect_ms"] > 0
            assert timing["first_byte_ms"] > 0
            assert timing["download_ms"] > 0
            assert (timing["tls_ms"] > 0) is https
            assert timing["total_ms"] >= timing["first_byte_ms"] + timing["download_ms"]


class TestALargeHttpsResponseOnTheRemoteHost:
    """REQ-3.4.1.4: an HTTPS response larger than one TLS record arrives whole on the host."""

    @pytest.mark.parametrize("version", ["1.2", "1.3"], ids=["tls12", "tls13"])
    @pytest.mark.parametrize("size", [20_000, 300_000], ids=["20KB", "300KB"])
    def test_a_body_response_arrives_whole(self, version: str, size: int, tmp_path: Path) -> None:
        with _target(_TlsTarget(tmp_path)) as target:
            response = _remote(
                _params(
                    f"{target.base}/bytes/{size}",
                    ca_cert=target.ca_pem,
                    tls_min_version=version,
                    tls_max_version=version,
                )
            )

        assert response["status"] == "passed", response["error"]
        value = response["return_value"]
        assert value["status_code"] == 200
        assert value["body"] == "a" * size
        assert value["size"] == size
        assert value["trace"]["tls"]["protocol"] == f"TLSv{version}"

    @pytest.mark.parametrize("version", ["1.2", "1.3"], ids=["tls12", "tls13"])
    @pytest.mark.parametrize("size", [20_000, 300_000], ids=["20KB", "300KB"])
    def test_a_file_response_arrives_whole(self, version: str, size: int, tmp_path: Path) -> None:
        target_file = tmp_path / "large.bin"
        with _target(_TlsTarget(tmp_path)) as target:
            response = _remote(
                _params(
                    f"{target.base}/bytes/{size}",
                    ca_cert=target.ca_pem,
                    tls_min_version=version,
                    tls_max_version=version,
                    response_mode="file",
                    file_path=str(target_file),
                )
            )

        assert response["status"] == "passed", response["error"]
        value = response["return_value"]
        assert target_file.read_bytes() == b"a" * size
        assert value["size"] == size
        assert value["sha256"] == hashlib.sha256(b"a" * size).hexdigest()

    def test_a_response_inside_one_record_still_arrives(self, tmp_path: Path) -> None:
        with _target(_TlsTarget(tmp_path)) as target:
            value = _passed(_params(f"{target.base}/bytes/1000", ca_cert=target.ca_pem))

        assert value["body"] == "a" * 1000
