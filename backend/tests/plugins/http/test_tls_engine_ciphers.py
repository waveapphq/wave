"""Record-layer bulk ciphers of the TLS engine: `cryptography` when it imports, else pure Python.

The handshake and every wire decision stay tlslite's (REQ-3.4.1.4, REQ-5.1.1); only the
AES-GCM, ChaCha20-Poly1305 and AES-CBC record ciphers run on `cryptography`, chosen per
connection when its record layer is set up, with tlslite's own pure-Python classes as the
fallback when `cryptography` does not import.
"""

import datetime
import hashlib
import os
import random
import socket
import sys
from dataclasses import dataclass
from typing import Any

import pytest
from tlslite.constants import CipherSuite
from tlslite.messages import ClientHello
from tlslite.utils.codec import Parser

from tests.plugins.http.conftest import RecordingHTTPServer, TLSMaterial
from wavecore.plugins import http_tls

# The swapped classes live in the engine itself; the fallback is tlslite's own.
_FAST_MODULE = "wavecore.plugins.http_tls"
_PURE_PREFIX = "tlslite.utils."
_TLS13 = (3, 4)
_TLS12 = (3, 3)
_TLS10 = (3, 1)
# Fixed key material: both record layers derive the same keys from it.
_MASTER_SECRET = bytearray(range(48))
_CLIENT_RANDOM = bytearray(range(32, 64))
_SERVER_RANDOM = bytearray(range(64, 96))
_CLIENT_TRAFFIC_SECRET = bytearray(range(100, 148))
_SERVER_TRAFFIC_SECRET = bytearray(range(150, 198))
_NONCE = bytearray(range(12))
_AAD = bytearray(b"\x17\x03\x03\x40\x11")
_PLAINTEXT = bytearray((index * 7) % 251 for index in range(16384))
# Two CBC records of whole blocks; the second takes its IV from the first's last block.
_FIRST_RECORD = bytearray((index * 3) % 256 for index in range(4096))
_SECOND_RECORD = bytearray((index * 5 + 1) % 256 for index in range(2048))
_DOWNLOAD = bytes((index * 11) % 256 for index in range(300_000))


def _hide_cryptography(monkeypatch: pytest.MonkeyPatch) -> None:
    """Make every `cryptography` import fail, as on a host that has none."""
    loaded = [name for name in sys.modules if name.split(".")[0] == "cryptography"]
    for name in {"cryptography", *loaded}:
        monkeypatch.setitem(sys.modules, name, None)


def _is_pure(context: Any) -> bool:
    return type(context).__module__.startswith(_PURE_PREFIX)


def _kind(context: Any) -> str:
    return type(context).__module__


@dataclass
class _Pair:
    """The client's write cipher and the server's read cipher for the client's direction."""

    write: Any
    read: Any


def _layer(client: bool, version: tuple[int, int]) -> Any:
    """The record layer a connection of the engine sets its ciphers up in."""
    layer = http_tls._PinnedConnection(object())._recordLayer
    layer.client = client
    layer.version = version
    return layer


def _pair(suite: int, version: tuple[int, int]) -> _Pair:
    client, server = _layer(True, version), _layer(False, version)
    for layer in (client, server):
        if version == _TLS13:
            layer.calcTLS1_3PendingState(
                suite, _CLIENT_TRAFFIC_SECRET, _SERVER_TRAFFIC_SECRET, None
            )
        else:
            layer.calcPendingStates(suite, _MASTER_SECRET, _CLIENT_RANDOM, _SERVER_RANDOM, None)
    return _Pair(client._pendingWriteState.encContext, server._pendingReadState.encContext)


def _pure_pair(monkeypatch: pytest.MonkeyPatch, suite: int, version: tuple[int, int]) -> _Pair:
    with monkeypatch.context() as hidden:
        _hide_cryptography(hidden)
        return _pair(suite, version)


_AEAD_CASES = [
    pytest.param(CipherSuite.TLS_AES_128_GCM_SHA256, _TLS13, id="tls13-aes-128-gcm"),
    pytest.param(CipherSuite.TLS_AES_256_GCM_SHA384, _TLS13, id="tls13-aes-256-gcm"),
    pytest.param(CipherSuite.TLS_CHACHA20_POLY1305_SHA256, _TLS13, id="tls13-chacha20-poly1305"),
    pytest.param(CipherSuite.TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256, _TLS12, id="tls12-aes-128-gcm"),
    pytest.param(CipherSuite.TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384, _TLS12, id="tls12-aes-256-gcm"),
    pytest.param(
        CipherSuite.TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305_SHA256,
        _TLS12,
        id="tls12-chacha20-poly1305",
    ),
]
_CBC_CASES = [
    pytest.param(CipherSuite.TLS_ECDHE_RSA_WITH_AES_128_CBC_SHA256, _TLS12, id="tls12-aes-128-cbc"),
    pytest.param(CipherSuite.TLS_ECDHE_RSA_WITH_AES_256_CBC_SHA384, _TLS12, id="tls12-aes-256-cbc"),
    pytest.param(CipherSuite.TLS_ECDHE_RSA_WITH_AES_128_CBC_SHA, _TLS10, id="tls10-aes-128-cbc"),
    pytest.param(CipherSuite.TLS_ECDHE_RSA_WITH_AES_256_CBC_SHA, _TLS10, id="tls10-aes-256-cbc"),
]


class TestFastCiphersSealAndOpen:
    """Each swapped cipher gives tlslite's pure-Python output for the same input."""

    @pytest.mark.parametrize(("suite", "version"), _AEAD_CASES)
    def test_an_aead_cipher_seals_and_opens_as_the_pure_python_class(
        self, monkeypatch: pytest.MonkeyPatch, suite: int, version: tuple[int, int]
    ) -> None:
        pure = _pure_pair(monkeypatch, suite, version)
        fast = _pair(suite, version)

        assert (_is_pure(pure.write), _is_pure(pure.read)) == (True, True)
        assert (_kind(fast.write), _kind(fast.read)) == (_FAST_MODULE, _FAST_MODULE)
        sealed = fast.write.seal(_NONCE, _PLAINTEXT, _AAD)
        assert sealed == pure.write.seal(_NONCE, _PLAINTEXT, _AAD)
        assert fast.read.open(_NONCE, sealed, _AAD) == _PLAINTEXT
        assert pure.read.open(_NONCE, sealed, _AAD) == _PLAINTEXT

    @pytest.mark.parametrize(("suite", "version"), _AEAD_CASES)
    def test_an_aead_cipher_opens_a_bad_tag_to_none(
        self, monkeypatch: pytest.MonkeyPatch, suite: int, version: tuple[int, int]
    ) -> None:
        pure = _pure_pair(monkeypatch, suite, version)
        sealed = pure.write.seal(_NONCE, _PLAINTEXT, _AAD)
        tampered = sealed[:-1] + bytearray([sealed[-1] ^ 0x01])
        fast = _pair(suite, version)

        assert pure.read.open(_NONCE, tampered, _AAD) is None
        assert _kind(fast.read) == _FAST_MODULE
        assert fast.read.open(_NONCE, tampered, _AAD) is None

    @pytest.mark.parametrize(("suite", "version"), _CBC_CASES)
    def test_cbc_encrypts_two_records_in_a_row_as_the_pure_python_class(
        self, monkeypatch: pytest.MonkeyPatch, suite: int, version: tuple[int, int]
    ) -> None:
        pure = _pure_pair(monkeypatch, suite, version)
        fast = _pair(suite, version)

        assert (_is_pure(pure.write), _is_pure(pure.read)) == (True, True)
        assert (_kind(fast.write), _kind(fast.read)) == (_FAST_MODULE, _FAST_MODULE)
        first = fast.write.encrypt(_FIRST_RECORD)
        second = fast.write.encrypt(_SECOND_RECORD)
        assert (first, second) == (
            pure.write.encrypt(_FIRST_RECORD),
            pure.write.encrypt(_SECOND_RECORD),
        )

    @pytest.mark.parametrize(("suite", "version"), _CBC_CASES)
    def test_cbc_decrypts_two_records_in_a_row_as_the_pure_python_class(
        self, monkeypatch: pytest.MonkeyPatch, suite: int, version: tuple[int, int]
    ) -> None:
        pure = _pure_pair(monkeypatch, suite, version)
        first = pure.write.encrypt(_FIRST_RECORD)
        second = pure.write.encrypt(_SECOND_RECORD)
        fast = _pair(suite, version)

        assert (pure.read.decrypt(first), pure.read.decrypt(second)) == (
            _FIRST_RECORD,
            _SECOND_RECORD,
        )
        assert _kind(fast.read) == _FAST_MODULE
        assert (fast.read.decrypt(first), fast.read.decrypt(second)) == (
            _FIRST_RECORD,
            _SECOND_RECORD,
        )


def _now() -> datetime.datetime:
    return datetime.datetime.now(datetime.UTC)


def _handshake(
    server: RecordingHTTPServer, material: TLSMaterial, version: str, cipher: str
) -> http_tls.HandshakeResult:
    config = http_tls.TLSClientConfig(
        min_version=version,
        max_version=version,
        cipher_names=[cipher],
        anchors_pem=material.ca_cert_pem,
    )
    sock = socket.create_connection(("127.0.0.1", server.server_address[1]), timeout=10)
    return http_tls.tls_handshake(sock, config, "127.0.0.1", _now())


def _download(result: http_tls.HandshakeResult) -> bytes:
    """The whole response to one GET, read until the server closes."""
    connection = result.connection
    connection.write(b"GET /blob HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
    received = bytearray()
    while chunk := connection.read(max=65536):
        received += chunk
    connection.close()
    return bytes(received)


def _record_kinds(result: http_tls.HandshakeResult) -> tuple[str, str]:
    layer = result.connection._recordLayer
    return _kind(layer._readState.encContext), _kind(layer._writeState.encContext)


_SUITES_BY_VERSION = [
    pytest.param("1.3", "TLS_AES_128_GCM_SHA256", id="tls13-aes-128-gcm"),
    pytest.param("1.3", "TLS_AES_256_GCM_SHA384", id="tls13-aes-256-gcm"),
    pytest.param("1.3", "TLS_CHACHA20_POLY1305_SHA256", id="tls13-chacha20-poly1305"),
    pytest.param("1.2", "ECDHE-ECDSA-AES128-GCM-SHA256", id="tls12-aes-128-gcm"),
    pytest.param("1.2", "ECDHE-ECDSA-AES256-GCM-SHA384", id="tls12-aes-256-gcm"),
    pytest.param("1.2", "ECDHE-ECDSA-CHACHA20-POLY1305", id="tls12-chacha20-poly1305"),
    pytest.param("1.2", "ECDHE-ECDSA-AES128-SHA256", id="tls12-aes-128-cbc"),
    pytest.param("1.2", "ECDHE-ECDSA-AES256-SHA384", id="tls12-aes-256-cbc"),
]


class TestTheEngineUsesTheFastCiphers:
    """A live connection of the engine runs its records on `cryptography`."""

    @pytest.mark.parametrize(("version", "cipher"), _SUITES_BY_VERSION)
    def test_a_connection_runs_its_records_on_cryptography(
        self,
        tls_server: RecordingHTTPServer,
        tls_material: TLSMaterial,
        version: str,
        cipher: str,
    ) -> None:
        tls_server.enqueue(body=_DOWNLOAD, content_type="application/octet-stream")
        result = _handshake(tls_server, tls_material, version, cipher)

        assert result.version == f"TLSv{version}"
        assert _record_kinds(result) == (_FAST_MODULE, _FAST_MODULE)
        received = _download(result)
        assert received.startswith(b"HTTP/1.1 200")
        assert hashlib.sha256(received[-len(_DOWNLOAD) :]).hexdigest() == (
            hashlib.sha256(_DOWNLOAD).hexdigest()
        )


class TestTheFallbackWithoutCryptography:
    """With `cryptography` hidden, a connection runs on tlslite's pure-Python ciphers."""

    @pytest.mark.parametrize(("version", "cipher"), _SUITES_BY_VERSION)
    def test_a_handshake_and_a_download_complete_on_the_pure_python_ciphers(
        self,
        monkeypatch: pytest.MonkeyPatch,
        tls_server: RecordingHTTPServer,
        tls_material: TLSMaterial,
        version: str,
        cipher: str,
    ) -> None:
        _hide_cryptography(monkeypatch)
        tls_server.enqueue(body=_DOWNLOAD, content_type="application/octet-stream")
        result = _handshake(tls_server, tls_material, version, cipher)

        read_kind, write_kind = _record_kinds(result)
        assert read_kind.startswith(_PURE_PREFIX)
        assert write_kind.startswith(_PURE_PREFIX)
        received = _download(result)
        assert received.startswith(b"HTTP/1.1 200")
        assert received.endswith(_DOWNLOAD)


def _client_hello(monkeypatch: pytest.MonkeyPatch, config: http_tls.TLSClientConfig) -> bytes:
    """The ClientHello record the engine sends, with every random byte drawn from one seed."""
    source = random.Random(20260719)
    with monkeypatch.context() as fixed:
        fixed.setattr(os, "urandom", source.randbytes)
        client, server = socket.socketpair()
        try:
            server.shutdown(socket.SHUT_WR)
            now = _now()
            with pytest.raises(http_tls.TLSHandshakeError):
                http_tls.tls_handshake(client, config, "tls.test", now)
            client.close()
            sent = b""
            while chunk := server.recv(65536):
                sent += chunk
        finally:
            client.close()
            server.close()
    return sent


_HELLO_CONFIGS = [
    pytest.param(
        http_tls.TLSClientConfig(
            min_version="1.3",
            max_version="1.3",
            cipher_names=["TLS_CHACHA20_POLY1305_SHA256", "TLS_AES_128_GCM_SHA256"],
            verify=False,
        ),
        id="tls13-pinned",
    ),
    pytest.param(
        http_tls.TLSClientConfig(
            min_version="1.2",
            max_version="1.2",
            cipher_names=["ECDHE-RSA-AES128-SHA256", "ECDHE-ECDSA-AES256-GCM-SHA384"],
            verify=False,
        ),
        id="tls12-pinned",
    ),
    pytest.param(
        http_tls.TLSClientConfig(min_version="1.0", max_version="1.3", verify=False),
        id="tls10-to-13-unset",
    ),
]


class TestTheClientHelloIsUnchanged:
    """The swap changes no byte of the ClientHello."""

    @pytest.mark.parametrize("config", _HELLO_CONFIGS)
    def test_the_hello_is_the_same_with_and_without_the_swap(
        self, monkeypatch: pytest.MonkeyPatch, config: http_tls.TLSClientConfig
    ) -> None:
        with_swap = _client_hello(monkeypatch, config)
        with monkeypatch.context() as hidden:
            _hide_cryptography(hidden)
            without_swap = _client_hello(monkeypatch, config)

        # Past the record header (5 bytes) and the handshake type byte.
        hello = ClientHello().parse(Parser(bytearray(with_swap[6:])))
        assert hello.cipher_suites[: len(http_tls.wire_cipher_codepoints(config))] == (
            http_tls.wire_cipher_codepoints(config)
        )
        assert with_swap == without_swap
