"""The HTTP block's request core, shared by the WAVE plugin and the remote bundle (REQ-3.4.1.4).

It holds what an HTTP block does around the wire: the request body of every body
mode, Max Size, retries, Max Redirects, the file download and the size, sha256 and
trace outputs, with the run log's texts. The WAVE plugin calls its pieces around its
own httpx transport; run drives a whole request over the transport the remote worker
hands it. Standard library only, plus the carried file-type table, file core and
home folder join, and no name the remote interpreter floor lacks.
"""

import base64
import hashlib
import os
import time
import urllib.parse
from collections.abc import Callable
from email.message import Message
from typing import Any, NamedTuple

from wavecore.plugins._content_types import content_type_for
from wavecore.plugins._file_ops import local_path
from wavecore.plugins._tls_material import from_home

Log = Callable[[str, str], None]

DEFAULT_BODY_CAP = 1048576
DEFAULT_RETRYABLE_CODES = ["502", "503", "504"]
FORM_CONTENT_TYPE = "application/x-www-form-urlencoded"
TOO_MANY_REDIRECTS = "Exceeded maximum allowed redirects."
FALLBACK_DOWNLOAD_NAME = "response"

_BINARY_MARKERS = ("image", "octet-stream", "application/pdf")
_REDIRECT_CODES = (301, 302, 303, 307, 308)
_KIB = 1024
_MIB = 1048576


class TransportError(Exception):
    """A request that got no whole reply; retried like every transport failure."""


class Reply(NamedTuple):
    """One exchange as the transport saw it: the reply and the request headers it sent."""

    status: int
    reason: str
    headers: list[tuple[str, str]]
    content: bytes
    sent: list[tuple[str, str]]
    tls: dict[str, Any]
    # Wire moments as (phase, time.time()) pairs, phase like connect.started or body.complete.
    wire: tuple[tuple[str, float], ...] = ()


Transport = Callable[[str, str, list[tuple[str, str]], bytes, float], Reply]


def humanize_size(num: int) -> str:
    """A byte count like '1.0 MB', '1.0 KB' or '512 B'."""
    if num >= _MIB:
        return f"{num / _MIB:.1f} MB"
    if num >= _KIB:
        return f"{num / _KIB:.1f} KB"
    return f"{num} B"


def capped(content: bytes, max_size: Any, response_mode: str) -> tuple[bytes, str | None]:
    """The reply cut to Max Size (1 MiB in body mode when empty) and the warning it gives."""
    cap = max_size or (DEFAULT_BODY_CAP if response_mode != "file" else None)
    if cap is None or len(content) <= cap:
        return content, None
    return content[:cap], f"Response size exceeded {humanize_size(cap)} - truncated"


def is_binary_content(content_type: str) -> bool:
    return any(marker in content_type for marker in _BINARY_MARKERS)


def body_text(content: bytes, content_type: str) -> str:
    """The body output: base64 for a binary type, else the text in its declared charset."""
    if is_binary_content(content_type):
        return base64.b64encode(content).decode("ascii")
    message = Message()
    message["content-type"] = content_type
    charset = message.get_content_charset() or "utf-8"
    return content.decode(charset, errors="replace")


def file_content_type(choice: str, source: str) -> str:
    """The File body's Content-Type: the one chosen, or the file extension's on auto."""
    if choice != "auto":
        return choice
    return content_type_for(source.rsplit("/", 1)[-1])


def form_body(fields: dict[str, Any]) -> bytes:
    return urllib.parse.urlencode(fields).encode()


def retry_status_warning(status: int, codes: list[Any], attempt: int, count: int) -> str | None:
    """The warning of a status that is retried, or None when the reply stands."""
    if str(status) not in codes or attempt >= count:
        return None
    return f"Retryable status code {status}, retrying ({attempt + 1}/{count})"


def retry_failure_warning(error: BaseException, attempt: int, count: int) -> str:
    return f"Request failed: {error}, retrying ({attempt + 1}/{count})"


def backoff_delay(attempt: int, delay: float, factor: float) -> float:
    """Seconds to wait before the retry that follows attempt ``attempt`` (counted from 0)."""
    return float(delay * (factor**attempt))


def request_line(method: str, url: str, query: dict[str, Any], timeout: Any) -> str:
    shown = url
    if query:
        shown = f"{url}?" + "&".join(f"{key}={value}" for key, value in query.items())
    return f"HTTP {method} {shown} (timeout: {timeout}s)"


def response_line(status: int, reason: str, seconds: float, size: int, content_type: str) -> str:
    shown = f"{size / _KIB:.1f} KB" if size >= _KIB else f"{size} B"
    kind = content_type or "no content-type"
    return f"HTTP {status} {reason} ({int(seconds * 1000)}ms, {shown}, {kind})"


def trace(
    attempts: list[list[dict[str, Any]]],
    tls: dict[str, Any],
    timing: dict[str, float],
    request_size: int,
    response_size: int,
) -> dict[str, Any]:
    """The trace output: every hop of every attempt marked redirect, retry or final."""
    hops: list[dict[str, Any]] = []
    for attempt_index, exchanges in enumerate(attempts):
        for exchange_index, exchange in enumerate(exchanges):
            if exchange_index < len(exchanges) - 1:
                kind = "redirect"
            elif attempt_index < len(attempts) - 1:
                kind = "retry"
            else:
                kind = "final"
            hops.append({"kind": kind, **exchange})
    return {
        "tls": tls,
        "timing": timing,
        "hops": hops,
        "sizes": {"request_body": request_size, "response": response_size},
    }


def wire_timing(wire: list[tuple[str, float]], total_ms: float) -> dict[str, float]:
    """The trace's timing breakdown from every exchange's wire moments, as WAVE measures it."""

    def first(name: str) -> float | None:
        return next((moment for phase, moment in wire if phase == name), None)

    def last(name: str) -> float | None:
        return next((moment for phase, moment in reversed(wire) if phase == name), None)

    def span(started: float | None, completed: float | None) -> float:
        if started is None or completed is None:
            return 0.0
        return max(completed - started, 0.0) * 1000

    return {
        "dns_ms": 0.0,
        "connect_ms": span(first("connect.started"), first("connect.complete")),
        "tls_ms": span(first("tls.started"), first("tls.complete")),
        "first_byte_ms": span(first("request.started"), first("headers.complete")),
        "download_ms": span(first("body.started"), last("body.complete")),
        "total_ms": total_ms,
    }


def download_name(disposition: str, url: str) -> str:
    """An empty File Path's name: Content-Disposition's file name, else the URL's last segment."""
    if disposition:
        message = Message()
        message["content-disposition"] = disposition
        filename = message.get_filename()
        if filename:
            return filename.rsplit("/", 1)[-1]
    basename = urllib.parse.urlparse(url).path.rsplit("/", 1)[-1]
    return basename or FALLBACK_DOWNLOAD_NAME


def unique_name(directory: str, name: str) -> str:
    """The name, or the name with a number before its extension when the folder has it."""
    if not os.path.exists(os.path.join(directory, name)):
        return name
    stem, ext = os.path.splitext(name)
    counter = 2
    while os.path.exists(os.path.join(directory, f"{stem}-{counter}{ext}")):
        counter += 1
    return f"{stem}-{counter}{ext}"


def header(headers: list[tuple[str, str]], name: str) -> str | None:
    """A header's last value, its name matched case-insensitively."""
    found = None
    for key, value in headers:
        if key.lower() == name.lower():
            found = value
    return found


def _text(value: Any) -> str:
    return "" if value is None else str(value)


def _file_bytes(source: str) -> bytes:
    path = local_path(source)
    if not os.path.isfile(path):
        raise FileNotFoundError(f"File not found: {source}")
    with open(path, "rb") as handle:
        return handle.read()


def _multipart(parts: list[dict[str, Any]]) -> tuple[bytes, str, int]:
    """The multipart body, its Content-Type and the size the trace counts (parts' own bytes)."""
    boundary = os.urandom(16).hex()
    body = b""
    size = 0
    for part in parts:
        name = _text(part.get("name"))
        head = f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"'
        if part.get("kind") == "file":
            source = _text(part.get("source"))
            if "data_base64" in part:
                data = base64.b64decode(part["data_base64"])
                filename = _text(part.get("filename"))
            else:
                data = _file_bytes(source)
                filename = os.path.basename(local_path(source))
            head += f'; filename="{filename}"\r\nContent-Type: {content_type_for(filename)}'
        else:
            data = _text(part.get("value")).encode()
        body += head.encode() + b"\r\n\r\n" + data + b"\r\n"
        size += len(data)
    body += f"--{boundary}--\r\n".encode()
    return body, f"multipart/form-data; boundary={boundary}", size


def request_body(params: dict[str, Any]) -> tuple[bytes, str | None, int]:
    """The body bytes, the Content-Type the body mode generates and the size the trace counts."""
    mode = params.get("body_mode", "text")
    if mode == "form":
        data = form_body({k: _text(v) for k, v in (params.get("form_fields") or {}).items()})
        return data, FORM_CONTENT_TYPE, len(data)
    if mode == "multipart":
        return _multipart(params.get("parts") or [])
    if mode == "file":
        source = _text(params.get("file_source"))
        if "file_source_base64" in params:
            data = base64.b64decode(params["file_source_base64"])
        else:
            data = _file_bytes(source)
        choice = _text(params.get("file_content_type") or "auto")
        return data, file_content_type(choice, source), len(data)
    data = _text(params.get("body")).encode()
    return data, None, len(data)


def _with_content_type(
    headers: list[tuple[str, str]], params: dict[str, Any], generated: str | None
) -> list[tuple[str, str]]:
    """The generated Content-Type replaces the rows of that name; multipart's always does."""
    mode = params.get("body_mode", "text")
    forced = mode == "multipart"
    if generated is None or not (forced or params.get("body_auto_headers", True)):
        return headers
    kept = [(key, value) for key, value in headers if key.lower() != "content-type"]
    return [*kept, ("Content-Type", generated)]


def _with_query(url: str, query: dict[str, Any]) -> str:
    if not query:
        return url
    encoded = urllib.parse.urlencode({key: _text(value) for key, value in query.items()})
    return url + ("&" if "?" in url else "?") + encoded


def redirect_method(status: int, method: str) -> str:
    """The method a redirect is followed with, as a browser follows it."""
    if status in (302, 303) and method != "HEAD":
        return "GET"
    if status == 301 and method == "POST":
        return "GET"
    return method


def _hop(method: str, url: str, reply: Reply, seconds: float) -> dict[str, Any]:
    return {
        "request": {
            "method": method,
            "url": url,
            "headers": [[name, value] for name, value in reply.sent],
        },
        "response": {
            "status": reply.status,
            "reason": reply.reason,
            "headers": [[name, value] for name, value in reply.headers],
        },
        "duration_ms": seconds * 1000,
    }


class _Request(NamedTuple):
    method: str
    url: str
    headers: list[tuple[str, str]]
    body: bytes


def _redirected(request: _Request, reply: Reply, location: str) -> _Request:
    url = urllib.parse.urljoin(request.url, location)
    method = redirect_method(reply.status, request.method)
    headers = request.headers
    body = request.body
    if method != request.method and method == "GET":
        body = b""
    if urllib.parse.urlsplit(url).netloc != urllib.parse.urlsplit(request.url).netloc:
        headers = [(key, value) for key, value in headers if key.lower() != "authorization"]
    return _Request(method, url, headers, body)


def _follow(
    request: _Request, params: dict[str, Any], transport: Transport
) -> tuple[list[dict[str, Any]], Reply, str]:
    """One attempt: the request and the redirects it is told to follow."""
    timeout = float(params.get("timeout", 30))
    follow = params.get("allow_redirects", True)
    most = params.get("max_redirects", 10)
    exchanges: list[dict[str, Any]] = []
    while True:
        started = time.time()
        reply = transport(request.method, request.url, request.headers, request.body, timeout)
        exchanges.append(_hop(request.method, request.url, reply, time.time() - started))
        location = header(reply.headers, "Location")
        if not follow or reply.status not in _REDIRECT_CODES or location is None:
            return exchanges, reply, request.url
        if len(exchanges) > most:
            raise TransportError(TOO_MANY_REDIRECTS)
        request = _redirected(request, reply, location)


def _attempts(
    request: _Request, params: dict[str, Any], log: Log, transport: Transport
) -> tuple[list[list[dict[str, Any]]], Reply, str, float]:
    """Every attempt the retry settings allow; the last one's reply stands."""
    count = params.get("retry_count", 0)
    delay = params.get("retry_delay", 1)
    factor = params.get("retry_backoff_factor", 2)
    codes = params.get("retryable_status_codes", DEFAULT_RETRYABLE_CODES)
    attempts: list[list[dict[str, Any]]] = []
    attempt = 0
    while True:
        started = time.time()
        try:
            exchanges, reply, final_url = _follow(request, params, transport)
        except TransportError as exc:
            if attempt >= count:
                raise
            log("WARN", retry_failure_warning(exc, attempt, count))
        else:
            seconds = time.time() - started
            attempts.append(exchanges)
            kind = header(reply.headers, "Content-Type") or ""
            size = len(reply.content)
            log("INFO", response_line(reply.status, reply.reason, seconds, size, kind))
            if final_url != request.url:
                log("INFO", f"Redirected to: {final_url}")
            warning = retry_status_warning(reply.status, codes, attempt, count)
            if warning is None:
                return attempts, reply, final_url, seconds
            log("WARN", warning)
        time.sleep(backoff_delay(attempt, delay, factor))
        attempt += 1


def _download(path: str | None, reply: Reply, final_url: str, content: bytes) -> dict[str, Any]:
    """Write the download where the block runs; an empty File Path names it in the home folder."""
    if path is None:
        directory = from_home("")
        name = download_name(header(reply.headers, "Content-Disposition") or "", final_url)
        path = os.path.join(directory, unique_name(directory, name))
    with open(path, "wb") as handle:
        handle.write(content)
    return {"body": path, "size": len(content), "sha256": hashlib.sha256(content).hexdigest()}


def run(
    params: dict[str, Any], headers: list[tuple[str, str]], log: Log, transport: Transport
) -> dict[str, Any]:
    """One HTTP block on this host; ``headers`` already carry the Auth section's header."""
    method = _text(params.get("method") or "GET").upper()
    query = params.get("query_params") or {}
    response_mode = params.get("response_mode", "body")
    file_path = _text(params.get("file_path")).strip()
    # Refused before anything is sent: a WAVE-side scheme names no place on this host.
    target = local_path(file_path) if response_mode == "file" and file_path else None
    body, generated, request_size = request_body(params)
    url = _with_query(params["url"], query)
    request = _Request(method, url, _with_content_type(headers, params, generated), body)
    log("INFO", request_line(method, params["url"], query, params.get("timeout", 30)))
    wire: list[tuple[str, float]] = []

    def timed(
        method: str, url: str, sent: list[tuple[str, str]], data: bytes, timeout: float
    ) -> Reply:
        reply = transport(method, url, sent, data, timeout)
        wire.extend(reply.wire)
        return reply

    started = time.time()
    attempts, reply, final_url, seconds = _attempts(request, params, log, timed)
    timing = wire_timing(wire, (time.time() - started) * 1000)
    content, warning = capped(reply.content, params.get("max_size"), response_mode)
    if warning is not None:
        log("WARN", warning)
    content_type = header(reply.headers, "Content-Type") or ""
    result: dict[str, Any] = {
        "status_code": reply.status,
        "headers": dict(reply.headers),
        "content_type": content_type,
        "response_time": seconds,
        "final_url": final_url,
        "trace": trace(attempts, reply.tls, timing, request_size, len(reply.content)),
    }
    if response_mode == "file":
        result.update(_download(target, reply, final_url, content))
    else:
        result.update({"body": body_text(content, content_type), "size": len(content)})
        result["sha256"] = ""
    return result
