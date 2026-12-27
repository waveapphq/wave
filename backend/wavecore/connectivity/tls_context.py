"""The TLS client context the SQL drivers and the OpenSearch REST core take (SQL-8)."""

import os
import socket
import ssl
import tempfile
from collections.abc import Callable, Iterator
from contextlib import ExitStack, contextmanager
from typing import Any

from wavecore.connectivity import trust_store


class _NamedContext(ssl.SSLContext):
    """Checks and sends the server name WAVE chose, whatever name the driver dials."""

    server_name = ""
    # Whether WAVE checks the certificate and its name; a driver may switch its own check off.
    checks = True

    def _keep_checks(self) -> None:
        """Puts back the check WAVE set: oracledb turns check_hostname off without a dn match."""
        if self.checks:
            self.verify_mode = ssl.CERT_REQUIRED
            self.check_hostname = True

    def wrap_socket(
        self,
        sock: socket.socket,
        server_side: bool = False,
        do_handshake_on_connect: bool = True,
        suppress_ragged_eofs: bool = True,
        server_hostname: str | bytes | None = None,
        session: ssl.SSLSession | None = None,
    ) -> ssl.SSLSocket:
        self._keep_checks()
        return super().wrap_socket(
            sock,
            server_side,
            do_handshake_on_connect,
            suppress_ragged_eofs,
            self.server_name,
            session,
        )

    def wrap_bio(
        self,
        incoming: ssl.MemoryBIO,
        outgoing: ssl.MemoryBIO,
        server_side: bool = False,
        server_hostname: str | bytes | None = None,
        session: ssl.SSLSession | None = None,
    ) -> ssl.SSLObject:
        self._keep_checks()
        return super().wrap_bio(incoming, outgoing, server_side, self.server_name, session)


@contextmanager
def _private_file(text: str) -> Iterator[str]:
    """PEM text in a file only this user can read, removed as soon as it is loaded."""
    handle, path = tempfile.mkstemp(suffix=".pem")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            stream.write(text)
        yield path
    finally:
        os.unlink(path)


def read_files(tls_rows: dict[str, Any]) -> tuple[str | None, str | None, str | None]:
    """The PEM text of the CA, client certificate and key rows the load uses, read from files."""
    # Loaded here: importing wavecore.plugins imports the SQL block, which imports the dialects.
    from wavecore.plugins import _tls_material as pem

    def _text(row: str, label: str) -> str:
        return pem.read_pem(located(str(tls_rows[row])), label)

    verify = tls_rows.get("verify_ssl", True)
    ca_pem = _text("ca_cert", pem.CA_CERTIFICATE) if verify and tls_rows.get("ca_cert") else None
    if not tls_rows.get("client_cert"):
        return ca_pem, None, None
    cert_pem = _text("client_cert", pem.CLIENT_CERTIFICATE)
    key_pem = _text("client_key", pem.CLIENT_KEY) if tls_rows.get("client_key") else None
    return ca_pem, cert_pem, key_pem


def load_material(
    tls_rows: dict[str, Any],
    trust: Callable[[str], Any],
    identity: Callable[[str, str | None], Any],
) -> None:
    """Hand a TLS library the CA (else WAVE's trust set) and the client pair as PEM files."""
    # Every file is read before any is handed over, so a non-PEM file stops the whole load.
    ca_pem, cert_pem, key_pem = read_files(tls_rows)
    if tls_rows.get("verify_ssl", True):
        anchors = ca_pem or trust_store.anchors_pem(trust_store.active_spec())
        with _private_file(anchors) as path:
            trust(path)
    if cert_pem:
        with ExitStack() as files:
            cert_path = files.enter_context(_private_file(cert_pem))
            key_path = None if key_pem is None else files.enter_context(_private_file(key_pem))
            identity(cert_path, key_path)


def located(material: str) -> str:
    """On the WAVE host a certificate path resolves as every Block path does (REQ-3.4.3.12)."""
    from wavecore.plugins._tls_material import NotPemText, is_pem

    try:
        from wavecore.plugins._file_paths import has_plugin_scheme, plain_path
    except ImportError:
        # A remote host carries no WAVE path resolver; read_pem starts there at the SSH user's home.
        return material
    if is_pem(material):
        return material
    if has_plugin_scheme(material):
        # A file that is there reached this point as its path (with_tls_files).
        raise NotPemText(f"{material.partition(':')[0]} file not found: {material}")
    return str(plain_path(material))


def build_context(tls_rows: dict[str, Any], server_name: str) -> ssl.SSLContext:
    """A client context that checks the certificate under `server_name`."""
    context = _NamedContext(ssl.PROTOCOL_TLS_CLIENT)
    context.server_name = server_name
    if not tls_rows.get("verify_ssl", True):
        context.checks = False
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
    trust_store.allow_partial_chain(context)
    load_material(
        tls_rows, lambda path: context.load_verify_locations(cafile=path), context.load_cert_chain
    )
    return context
