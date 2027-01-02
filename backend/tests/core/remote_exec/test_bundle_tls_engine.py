"""The TLS engine rides the remote bundle with its record-cipher swap (REQ-3.4.1.3, REQ-3.4.1.4).

The worker loads the engine at start from the in-memory source table; `cryptography` arrives
later, as a pushed build unpacked first on the import path. A connection set up once the
build is there runs its records on `cryptography`; a host with no build runs tlslite's own
pure-Python ciphers, with the same bytes on the wire.
"""

import json
import queue
import ssl
import subprocess
import sys
import threading
import time
import zipfile
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import distribution
from pathlib import Path
from typing import Any

import wavecore
from tests.core.remote_exec._vendorability import (
    FUNCTION,
    TRY,
    import_sites,
    is_stdlib,
    matches,
    parses_at_the_floor,
    post_floor_names,
)
from tests.core.remote_exec.test_bundle import _pump, _run_bundle_lines, _time_left
from tests.plugins.http import tls_material
from wavecore.core.remote_exec import runner
from wavecore.core.remote_exec.bundle import _vendored_sources, build_bundle, worker_bootstrap

_ENGINE = "wavecore.plugins.http_tls"
_ENGINE_PATH = Path(str(wavecore.__file__)).parent / "plugins" / "http_tls.py"
_FAST_MODULE = _ENGINE
_PURE_PREFIX = "tlslite.utils."
_CATALOG = "wavecore.connectivity.tls_capabilities"
_TLS_BUILDS = ("cryptography", "cffi")
_RUN_TIMEOUT_S = 60

# A purpose-built probe: one handshake through the bundled engine, then the record ciphers' kind.
_CIPHER_PROBE = (
    "_PLUGINS = {",
    "def _cipher_probe(params):\n"
    "    sock = socket.create_connection(('127.0.0.1', params['port']), 10)\n"
    "    config = http_tls.TLSClientConfig(\n"
    "        min_version=params['version'], max_version=params['version'],\n"
    "        cipher_names=[params['cipher']], verify=False)\n"
    "    result = http_tls.tls_handshake(\n"
    "        sock, config, '127.0.0.1', datetime.datetime.now(datetime.timezone.utc))\n"
    "    layer = result.connection._recordLayer\n"
    "    kinds = [type(layer._readState.encContext).__module__,\n"
    "             type(layer._writeState.encContext).__module__]\n"
    "    result.connection.close()\n"
    "    try:\n"
    "        import cryptography\n"
    "    except ImportError:\n"
    "        where = None\n"
    "    else:\n"
    "        where = cryptography.__file__\n"
    "    return {'version': result.version, 'kinds': kinds, 'cryptography': where}\n"
    "\n\n"
    '_PLUGINS = {"cipher-probe": lambda params, variables, logs: _cipher_probe(params), ',
)


class _OkHandler(BaseHTTPRequestHandler):
    """Answers every GET with a short body."""

    def do_GET(self) -> None:  # noqa: N802 - http.server contract
        self.send_response(200)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"ok")

    def log_message(self, *args: Any) -> None:  # silence the test server
        pass


@contextmanager
def _tls_server(tmp_path: Path) -> Iterator[int]:
    """An HTTPS server for 127.0.0.1; yields its port."""
    root = tls_material.make_credential("Cipher Root", is_ca=True)
    leaf = tls_material.make_credential("localhost", issuer=root, san_ips=["127.0.0.1"])
    (tmp_path / "cert.pem").write_text(leaf.cert_pem)
    (tmp_path / "key.pem").write_text(leaf.key_pem)
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), _OkHandler)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(str(tmp_path / "cert.pem"), str(tmp_path / "key.pem"))
    # CodeQL exclusion: CQL-TLS-001
    httpd.socket = context.wrap_socket(httpd.socket, server_side=True)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        yield httpd.server_address[1]
    finally:
        httpd.shutdown()
        thread.join()


def _tls_builds(folder: Path) -> list[Path]:
    """Wheels of the `cryptography` and `cffi` builds installed for the interpreter running the
    tests, so the worker it starts imports them; the carried cache is git-ignored."""
    paths: list[Path] = []
    for name in _TLS_BUILDS:
        dist = distribution(name)
        path = folder / f"{name}-{dist.version}-installed.whl"
        with zipfile.ZipFile(path, "w") as archive:
            for file in dist.files or []:
                if "__pycache__" not in file.parts:
                    archive.write(Path(str(dist.locate_file(file))), str(file))
        paths.append(path)
    return paths


def _probe(port: int, version: str, cipher: str) -> dict[str, Any]:
    params = {"port": port, "version": version, "cipher": cipher}
    return {"plugin_id": "cipher-probe", "params": params, "variables": {}}


def _payload() -> bytes:
    old, new = _CIPHER_PROBE
    text = build_bundle("http-client").decode("utf-8")
    assert old in text
    return text.replace(old, new, 1).encode("utf-8")


def _run_worker(steps: list[dict[str, Any] | str]) -> list[dict[str, Any]]:
    """One bare worker with no site-packages: a dict is a request answered before the next
    step, a string is a line the worker answers nothing to, such as a wheel line."""
    payload = _payload()
    deadline = time.monotonic() + _RUN_TIMEOUT_S
    proc = subprocess.Popen(
        [sys.executable, "-S", "-c", worker_bootstrap()],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    assert proc.stdin is not None
    assert proc.stdout is not None
    lines: queue.Queue[bytes] = queue.Queue()
    threading.Thread(target=_pump, args=(proc.stdout, lines), daemon=True).start()
    answers: list[dict[str, Any]] = []
    try:
        proc.stdin.write(f"{len(payload)}\n".encode() + payload)
        for step in steps:
            if isinstance(step, str):
                proc.stdin.write(step.encode("utf-8"))
                continue
            proc.stdin.write((json.dumps(step) + "\n").encode())
            proc.stdin.flush()
            answers.append(json.loads(lines.get(timeout=_time_left(deadline))))
    finally:
        with suppress(BrokenPipeError):
            proc.stdin.close()
        proc.wait(timeout=_time_left(deadline))
    return answers


def _in_worker_wheels(module_file: str | None) -> bool:
    """Whether a module was loaded from the worker's own folder of pushed builds."""
    if module_file is None:
        return False
    package_dir = Path(module_file).parent
    return package_dir.parent.name == "wheels" and (
        package_dir.parent.parent.name.startswith("wave-worker-")
    )


def _passed(answer: dict[str, Any]) -> Any:
    assert answer["status"] == "passed", answer["error"]
    return answer["return_value"]


_PROBE_SUITES = [("1.3", "TLS_AES_128_GCM_SHA256"), ("1.2", "ECDHE-RSA-AES128-SHA256")]


class TestTheBundleCarriesTheEngineWithItsSwap:
    """The engine rides verbatim and stays loadable by a Python 3.10 host's in-memory loader."""

    def test_the_engine_rides_as_its_source_on_disk(self) -> None:
        assert _vendored_sources()[_ENGINE] == _ENGINE_PATH.read_text(encoding="utf-8")

    def test_the_engine_parses_at_the_interpreter_floor(self) -> None:
        source = _ENGINE_PATH.read_text(encoding="utf-8")

        assert parses_at_the_floor(source)
        assert post_floor_names(source) == set()

    def test_the_engine_imports_the_stdlib_tlslite_and_an_optional_cryptography_only(
        self,
    ) -> None:
        sites = import_sites(_ENGINE, _ENGINE_PATH)

        outside = [
            sorted(site.names)
            for site in sites
            if not (
                is_stdlib(site.names)
                or matches(site.module, "tlslite")
                or _CATALOG in site.names
                or (matches(site.module, "cryptography") and site.guards & {TRY, FUNCTION})
            )
        ]
        assert outside == []

    def test_with_the_fitting_builds_pushed_a_connection_runs_on_cryptography(
        self, tmp_path: Path
    ) -> None:
        builds = _tls_builds(tmp_path)

        with _tls_server(tmp_path) as port:
            answers = _run_bundle_lines(
                [_probe(port, version, cipher) for version, cipher in _PROBE_SUITES],
                isolated=True,
                source_patch=_CIPHER_PROBE,
                frames=[runner.wheel_frame(builds)],
            )

        assert sorted(path.name.split("-")[0] for path in builds) == sorted(_TLS_BUILDS)
        assert [_passed(answer)["version"] for answer in answers] == ["TLSv1.3", "TLSv1.2"]
        assert all(_in_worker_wheels(_passed(answer)["cryptography"]) for answer in answers)
        assert [_passed(answer)["kinds"] for answer in answers] == [
            [_FAST_MODULE, _FAST_MODULE],
            [_FAST_MODULE, _FAST_MODULE],
        ]


class TestAHostWithoutCryptography:
    """No build pushed: the engine loads and runs on tlslite's pure-Python ciphers."""

    def test_a_connection_runs_on_the_pure_python_ciphers(self, tmp_path: Path) -> None:
        with _tls_server(tmp_path) as port:
            answers = _run_bundle_lines(
                [_probe(port, version, cipher) for version, cipher in _PROBE_SUITES],
                isolated=True,
                source_patch=_CIPHER_PROBE,
            )

        assert [_passed(answer)["cryptography"] for answer in answers] == [None, None]
        kinds = [kind for answer in answers for kind in _passed(answer)["kinds"]]
        assert len(kinds) == 4
        assert all(kind.startswith(_PURE_PREFIX) for kind in kinds), kinds


class TestTheEnginePicksUpBuildsThatArriveLater:
    """Builds pushed after the engine loaded serve the next connection."""

    def test_the_next_connection_after_the_push_runs_on_cryptography(self, tmp_path: Path) -> None:
        with _tls_server(tmp_path) as port:
            before, after = _run_worker(
                [
                    _probe(port, "1.3", "TLS_AES_128_GCM_SHA256"),
                    runner.wheel_frame(_tls_builds(tmp_path)),
                    _probe(port, "1.3", "TLS_AES_128_GCM_SHA256"),
                ]
            )

        assert _passed(before)["cryptography"] is None
        assert all(kind.startswith(_PURE_PREFIX) for kind in _passed(before)["kinds"])
        assert _in_worker_wheels(_passed(after)["cryptography"])
        assert _passed(after)["kinds"] == [_FAST_MODULE, _FAST_MODULE]
