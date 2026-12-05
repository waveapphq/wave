"""The shared HTTP core's whole request run on a fake transport (REQ-3.4.1.4, REQ-3.4.3.10).

The remote worker drives a request through run() with its own transport; these tests drive the
same run() in process, so every body mode, the query string, redirects, retries, Max Size and
the file download are pinned where the coverage sees them.
"""

import base64
import hashlib
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from wavecore.plugins import _http_core as http_core

_URL = "http://target.test/api"
_DOWNLOAD = bytes(range(256)) * 4
_PNG_BYTES = b"\x89PNG\r\n\x1a\nimage"

Step = http_core.Reply | Exception


def _reply(
    status: int = 200,
    content: bytes = b"OK",
    headers: list[tuple[str, str]] | None = None,
    reason: str = "OK",
) -> http_core.Reply:
    return http_core.Reply(
        status=status,
        reason=reason,
        headers=headers if headers is not None else [("Content-Type", "text/plain")],
        content=content,
        sent=[("Accept", "*/*")],
        tls={},
    )


def _moved(status: int, location: str) -> http_core.Reply:
    return _reply(status, b"", [("Location", location)], reason="Moved")


class _Wire:
    """A fake transport: each call takes the next scripted step, the last one repeating."""

    def __init__(self, *steps: Step) -> None:
        self._steps = list(steps) or [_reply()]
        self.calls: list[dict[str, Any]] = []

    def __call__(
        self, method: str, url: str, headers: list[tuple[str, str]], body: bytes, timeout: float
    ) -> http_core.Reply:
        self.calls.append(
            {"method": method, "url": url, "headers": headers, "body": body, "timeout": timeout}
        )
        step = self._steps[min(len(self.calls), len(self._steps)) - 1]
        if isinstance(step, Exception):
            raise step
        return step


class _Log:
    """The run log the core writes, as (level, text) pairs."""

    def __init__(self) -> None:
        self.lines: list[tuple[str, str]] = []

    def __call__(self, level: str, text: str) -> None:
        self.lines.append((level, text))

    def at(self, level: str) -> list[str]:
        return [text for kind, text in self.lines if kind == level]


def _run(
    params: dict[str, Any],
    wire: _Wire,
    headers: list[tuple[str, str]] | None = None,
    log: _Log | None = None,
) -> dict[str, Any]:
    request = {"method": "GET", "url": _URL, "retry_delay": 0, **params}
    return http_core.run(request, list(headers or []), log or _Log(), wire)


def _content_type(call: dict[str, Any]) -> str | None:
    return http_core.header(call["headers"], "Content-Type")


def _parts(call: dict[str, Any]) -> list[tuple[str, bytes]]:
    """Each multipart part as its head and its data."""
    boundary = re.search(r"boundary=(\w+)", _content_type(call) or "")
    assert boundary, _content_type(call)
    marker = b"--" + boundary.group(1).encode()
    pieces = call["body"].split(marker)
    assert pieces[0] == b""
    assert pieces[-1] == b"--\r\n"
    found = []
    for piece in pieces[1:-1]:
        head, _, data = piece.partition(b"\r\n\r\n")
        assert data.endswith(b"\r\n")
        found.append((head.decode().strip(), data[:-2]))
    return found


@pytest.fixture
def host_file(tmp_path: Path) -> Callable[[str, bytes], str]:
    def make(name: str, data: bytes) -> str:
        path = tmp_path / name
        path.write_bytes(data)
        return str(path)

    return make


class TestEveryBodyMode:
    def test_a_text_body_is_sent_as_written_with_no_generated_type(self):
        wire = _Wire()

        result = _run({"method": "POST", "body": "plain words"}, wire, [("X-Kind", "note")])

        assert wire.calls[0]["body"] == b"plain words"
        assert wire.calls[0]["headers"] == [("X-Kind", "note")]
        assert result["trace"]["sizes"]["request_body"] == len(b"plain words")

    def test_a_missing_text_body_sends_nothing(self):
        wire = _Wire()

        _run({"method": "POST", "body": None}, wire)

        assert wire.calls[0]["body"] == b""

    def test_a_form_body_is_url_encoded_and_replaces_a_written_content_type(self):
        wire = _Wire()
        fields = {"a": 1, "b": "x y", "c": None}

        result = _run(
            {"method": "POST", "body_mode": "form", "form_fields": fields},
            wire,
            [("content-type", "text/plain"), ("X-Kind", "form")],
        )

        assert wire.calls[0]["body"] == b"a=1&b=x+y&c="
        assert wire.calls[0]["headers"] == [
            ("X-Kind", "form"),
            ("Content-Type", http_core.FORM_CONTENT_TYPE),
        ]
        assert result["trace"]["sizes"]["request_body"] == len(b"a=1&b=x+y&c=")

    def test_auto_headers_off_keeps_the_written_content_type(self):
        wire = _Wire()

        _run(
            {
                "method": "POST",
                "body_mode": "form",
                "form_fields": {"a": "1"},
                "body_auto_headers": False,
            },
            wire,
            [("Content-Type", "text/custom")],
        )

        assert wire.calls[0]["headers"] == [("Content-Type", "text/custom")]
        assert wire.calls[0]["body"] == b"a=1"

    def test_auto_headers_off_still_generates_the_multipart_type(self):
        wire = _Wire()

        _run(
            {
                "method": "POST",
                "body_mode": "multipart",
                "parts": [{"kind": "text", "name": "note", "value": "hi"}],
                "body_auto_headers": False,
            },
            wire,
            [("Content-Type", "text/custom")],
        )

        assert [key for key, _ in wire.calls[0]["headers"]] == ["Content-Type"]
        assert _content_type(wire.calls[0]).startswith("multipart/form-data; boundary=")

    def test_a_file_body_from_a_host_path_is_sent_whole_with_its_auto_type(self, host_file):
        source = host_file("order.json", b'{"order": 7}')
        wire = _Wire()

        result = _run({"method": "PUT", "body_mode": "file", "file_source": source}, wire)

        assert wire.calls[0]["body"] == b'{"order": 7}'
        assert _content_type(wire.calls[0]) == "application/json"
        assert result["trace"]["sizes"]["request_body"] == len(b'{"order": 7}')

    def test_a_file_body_keeps_a_chosen_content_type(self, host_file):
        source = host_file("order.json", b"{}")
        wire = _Wire()

        _run(
            {
                "method": "PUT",
                "body_mode": "file",
                "file_source": source,
                "file_content_type": "text/plain",
            },
            wire,
        )

        assert _content_type(wire.calls[0]) == "text/plain"

    def test_a_file_body_read_on_wave_is_sent_from_its_base64(self):
        wire = _Wire()
        params = {
            "method": "POST",
            "body_mode": "file",
            "file_source": "testdata://shots/logo.png",
            "file_source_base64": base64.b64encode(_PNG_BYTES).decode("ascii"),
        }

        result = _run(params, wire)

        assert wire.calls[0]["body"] == _PNG_BYTES
        assert _content_type(wire.calls[0]) == "image/png"
        assert result["trace"]["sizes"]["request_body"] == len(_PNG_BYTES)

    def test_a_multipart_body_carries_its_text_file_and_base64_parts(self, host_file):
        source = host_file("notes.txt", b"from the host")
        wire = _Wire()
        parts = [
            {"kind": "text", "name": "note", "value": "hello"},
            {"kind": "file", "name": "doc", "source": source},
            {
                "kind": "file",
                "name": "logo",
                "source": "artifact://logo.png",
                "filename": "logo.png",
                "data_base64": base64.b64encode(_PNG_BYTES).decode("ascii"),
            },
        ]

        result = _run({"method": "POST", "body_mode": "multipart", "parts": parts}, wire)

        assert _parts(wire.calls[0]) == [
            ('Content-Disposition: form-data; name="note"', b"hello"),
            (
                'Content-Disposition: form-data; name="doc"; filename="notes.txt"\r\n'
                "Content-Type: text/plain",
                b"from the host",
            ),
            (
                'Content-Disposition: form-data; name="logo"; filename="logo.png"\r\n'
                "Content-Type: image/png",
                _PNG_BYTES,
            ),
        ]
        expected_size = len(b"hello") + len(b"from the host") + len(_PNG_BYTES)
        assert result["trace"]["sizes"]["request_body"] == expected_size

    def test_a_missing_file_body_fails_before_anything_is_sent(self, tmp_path):
        source = str(tmp_path / "absent.json")
        wire = _Wire()

        with pytest.raises(FileNotFoundError, match=f"^File not found: {re.escape(source)}$"):
            _run({"method": "POST", "body_mode": "file", "file_source": source}, wire)

        assert wire.calls == []

    def test_a_missing_multipart_file_fails_before_anything_is_sent(self, tmp_path):
        source = str(tmp_path / "absent.txt")
        wire = _Wire()
        parts = [{"kind": "file", "name": "doc", "source": source}]

        with pytest.raises(FileNotFoundError, match=f"^File not found: {re.escape(source)}$"):
            _run({"method": "POST", "body_mode": "multipart", "parts": parts}, wire)

        assert wire.calls == []


class TestTheQueryString:
    def test_query_parameters_are_encoded_onto_the_url_and_shown_in_the_log(self):
        wire = _Wire()
        log = _Log()

        _run({"query_params": {"q": "a b", "n": 2}, "timeout": 5}, wire, log=log)

        assert wire.calls[0]["url"] == f"{_URL}?q=a+b&n=2"
        assert wire.calls[0]["timeout"] == pytest.approx(5.0)
        assert log.at("INFO")[0] == f"HTTP GET {_URL}?q=a b&n=2 (timeout: 5s)"

    def test_a_url_with_a_query_gets_the_parameters_after_an_ampersand(self):
        wire = _Wire()

        _run({"url": f"{_URL}?page=1", "query_params": {"q": "x"}}, wire)

        assert wire.calls[0]["url"] == f"{_URL}?page=1&q=x"

    def test_no_query_parameters_leave_the_url_untouched(self):
        wire = _Wire()

        _run({"query_params": {}}, wire)

        assert wire.calls[0]["url"] == _URL


class TestRedirects:
    @pytest.mark.parametrize(
        ("status", "method", "followed"),
        [
            (301, "POST", "GET"),
            (301, "PUT", "PUT"),
            (302, "POST", "GET"),
            (302, "HEAD", "HEAD"),
            (303, "PUT", "GET"),
            (307, "POST", "POST"),
            (308, "PATCH", "PATCH"),
        ],
    )
    def test_the_redirect_is_followed_with_the_method_a_browser_uses(
        self, status, method, followed
    ):
        wire = _Wire(_moved(status, "/next"), _reply(content=b"landed"))

        result = _run({"method": method, "body": "payload"}, wire)

        assert [(call["method"], call["url"]) for call in wire.calls] == [
            (method, _URL),
            (followed, "http://target.test/next"),
        ]
        changed_to_get = followed == "GET" and method != "GET"
        assert wire.calls[1]["body"] == (b"" if changed_to_get else b"payload")
        assert result["final_url"] == "http://target.test/next"
        assert result["body"] == "landed"

    def test_the_hops_and_the_redirect_line_reach_the_trace_and_the_log(self):
        wire = _Wire(_moved(302, "/a"), _moved(302, "/b"), _reply())
        log = _Log()

        result = _run({}, wire, log=log)

        hops = result["trace"]["hops"]
        assert [hop["kind"] for hop in hops] == ["redirect", "redirect", "final"]
        assert [hop["request"]["url"] for hop in hops] == [
            _URL,
            "http://target.test/a",
            "http://target.test/b",
        ]
        assert hops[0]["response"]["status"] == 302
        assert hops[0]["request"]["headers"] == [["Accept", "*/*"]]
        assert "Redirected to: http://target.test/b" in log.at("INFO")

    def test_a_redirect_to_another_origin_drops_the_authorization_header(self):
        wire = _Wire(_moved(302, "http://other.test/x"), _reply())
        sent = [("Authorization", "Bearer abc"), ("X-Kind", "kept")]

        _run({}, wire, sent)

        assert wire.calls[0]["headers"] == sent
        assert wire.calls[1]["headers"] == [("X-Kind", "kept")]

    def test_a_redirect_on_the_same_origin_keeps_the_authorization_header(self):
        wire = _Wire(_moved(302, "/x"), _reply())
        sent = [("authorization", "Bearer abc")]

        _run({}, wire, sent)

        assert wire.calls[1]["headers"] == sent

    def test_redirects_off_return_the_redirect_itself(self):
        wire = _Wire(_moved(302, "/next"))

        result = _run({"allow_redirects": False}, wire)

        assert len(wire.calls) == 1
        assert result["status_code"] == 302
        assert result["final_url"] == _URL

    def test_a_redirect_with_no_location_is_the_reply(self):
        wire = _Wire(_reply(301, b"", [], reason="Moved"))

        result = _run({}, wire)

        assert len(wire.calls) == 1
        assert result["status_code"] == 301

    def test_one_redirect_past_max_redirects_fails_with_too_many_redirects(self):
        wire = _Wire(_moved(302, "/again"))

        with pytest.raises(http_core.TransportError, match=f"^{http_core.TOO_MANY_REDIRECTS}$"):
            _run({"max_redirects": 2}, wire)

        assert len(wire.calls) == 3

    def test_redirects_up_to_max_redirects_are_followed(self):
        wire = _Wire(_moved(302, "/a"), _moved(302, "/b"), _reply(content=b"end"))

        result = _run({"max_redirects": 2}, wire)

        assert len(wire.calls) == 3
        assert result["body"] == "end"


class TestRetries:
    def test_a_transport_error_is_retried_then_raised(self):
        wire = _Wire(http_core.TransportError("connection reset"))
        log = _Log()

        with pytest.raises(http_core.TransportError, match="^connection reset$"):
            _run({"retry_count": 2}, wire, log=log)

        assert len(wire.calls) == 3
        assert log.at("WARN") == [
            "Request failed: connection reset, retrying (1/2)",
            "Request failed: connection reset, retrying (2/2)",
        ]

    def test_a_transport_error_then_a_reply_gives_the_reply(self):
        wire = _Wire(http_core.TransportError("connection reset"), _reply(content=b"second"))

        result = _run({"retry_count": 1}, wire)

        assert len(wire.calls) == 2
        assert result["body"] == "second"
        assert [hop["kind"] for hop in result["trace"]["hops"]] == ["final"]

    def test_a_transport_error_with_no_retries_is_raised_at_once(self):
        wire = _Wire(http_core.TransportError("refused"))

        with pytest.raises(http_core.TransportError, match="^refused$"):
            _run({}, wire)

        assert len(wire.calls) == 1

    def test_a_retryable_status_is_retried_with_the_warning(self):
        wire = _Wire(_reply(503, b"busy", reason="Service Unavailable"), _reply(content=b"ok"))
        log = _Log()

        result = _run({"retry_count": 1}, wire, log=log)

        assert result["status_code"] == 200
        assert result["body"] == "ok"
        assert log.at("WARN") == ["Retryable status code 503, retrying (1/1)"]
        assert [hop["kind"] for hop in result["trace"]["hops"]] == ["retry", "final"]

    def test_the_last_retryable_status_stands_when_the_retries_run_out(self):
        wire = _Wire(_reply(503, b"busy", reason="Service Unavailable"))

        result = _run({"retry_count": 1}, wire)

        assert len(wire.calls) == 2
        assert result["status_code"] == 503

    def test_a_status_outside_the_retryable_codes_is_not_retried(self):
        wire = _Wire(_reply(500, b"broken", reason="Internal Server Error"))
        log = _Log()

        result = _run({"retry_count": 3, "retryable_status_codes": ["503"]}, wire, log=log)

        assert len(wire.calls) == 1
        assert result["status_code"] == 500
        assert log.at("WARN") == []

    def test_the_backoff_waits_grow_by_the_factor(self, monkeypatch):
        waits: list[float] = []
        monkeypatch.setattr(http_core.time, "sleep", waits.append)
        wire = _Wire(_reply(502, b"", reason="Bad Gateway"))

        _run({"retry_count": 3, "retry_delay": 1, "retry_backoff_factor": 2}, wire)

        assert waits == [1.0, 2.0, 4.0]


class TestMaxSize:
    def test_a_body_over_max_size_is_truncated_with_the_warning(self):
        wire = _Wire(_reply(content=b"a" * 20))
        log = _Log()

        result = _run({"max_size": 10}, wire, log=log)

        assert result["body"] == "a" * 10
        assert result["size"] == 10
        assert result["sha256"] == ""
        assert result["trace"]["sizes"]["response"] == 20
        assert log.at("WARN") == ["Response size exceeded 10 B - truncated"]

    def test_an_empty_max_size_caps_a_body_at_one_mebibyte(self):
        wire = _Wire(_reply(content=b"a" * (http_core.DEFAULT_BODY_CAP + 5)))
        log = _Log()

        result = _run({"max_size": None}, wire, log=log)

        assert result["size"] == http_core.DEFAULT_BODY_CAP
        assert log.at("WARN") == ["Response size exceeded 1.0 MB - truncated"]

    def test_a_body_under_max_size_is_whole_and_gives_no_warning(self):
        wire = _Wire(_reply(content=b"short"))
        log = _Log()

        result = _run({"max_size": 10}, wire, log=log)

        assert result["body"] == "short"
        assert log.at("WARN") == []

    def test_a_binary_body_is_base64(self):
        wire = _Wire(_reply(content=_PNG_BYTES, headers=[("Content-Type", "image/png")]))

        result = _run({}, wire)

        assert result["body"] == base64.b64encode(_PNG_BYTES).decode("ascii")
        assert result["content_type"] == "image/png"


class TestTheDownload:
    def test_a_file_path_on_the_host_receives_the_download(self, tmp_path):
        target = tmp_path / "out.bin"
        wire = _Wire(_reply(content=_DOWNLOAD, headers=[("Content-Type", "application/zip")]))

        result = _run({"response_mode": "file", "file_path": f" {target} "}, wire)

        assert target.read_bytes() == _DOWNLOAD
        assert result["body"] == str(target)
        assert result["size"] == len(_DOWNLOAD)
        assert result["sha256"] == hashlib.sha256(_DOWNLOAD).hexdigest()

    def test_max_size_caps_the_download(self, tmp_path):
        target = tmp_path / "out.bin"
        wire = _Wire(_reply(content=_DOWNLOAD))
        log = _Log()

        result = _run(
            {"response_mode": "file", "file_path": str(target), "max_size": 16}, wire, log=log
        )

        assert target.read_bytes() == _DOWNLOAD[:16]
        assert result["size"] == 16
        assert result["sha256"] == hashlib.sha256(_DOWNLOAD[:16]).hexdigest()
        assert log.at("WARN") == ["Response size exceeded 16 B - truncated"]

    def test_file_mode_has_no_default_size_cap(self, tmp_path):
        target = tmp_path / "big.bin"
        data = b"a" * (http_core.DEFAULT_BODY_CAP + 10)
        wire = _Wire(_reply(content=data))
        log = _Log()

        _run({"response_mode": "file", "file_path": str(target)}, wire, log=log)

        assert target.stat().st_size == len(data)
        assert log.at("WARN") == []

    def test_an_empty_file_path_names_the_file_in_the_home_folder(self, tmp_path, monkeypatch):
        monkeypatch.setenv("HOME", str(tmp_path))
        disposition = [("Content-Disposition", 'attachment; filename="report.bin"')]
        wire = _Wire(_reply(content=_DOWNLOAD, headers=disposition))

        result = _run({"response_mode": "file", "file_path": ""}, wire)

        assert (tmp_path / "report.bin").read_bytes() == _DOWNLOAD
        assert result["body"] == str(tmp_path / "report.bin")

    def test_an_auto_name_that_is_taken_gets_a_number(self, tmp_path, monkeypatch):
        monkeypatch.setenv("HOME", str(tmp_path))
        (tmp_path / "data.csv").write_bytes(b"older")
        wire = _Wire(_reply(content=b"newer"))

        result = _run({"url": "http://target.test/files/data.csv", "response_mode": "file"}, wire)

        assert result["body"] == str(tmp_path / "data-2.csv")
        assert (tmp_path / "data.csv").read_bytes() == b"older"
        assert (tmp_path / "data-2.csv").read_bytes() == b"newer"

    def test_a_url_with_no_file_name_falls_back_to_response(self, tmp_path, monkeypatch):
        monkeypatch.setenv("HOME", str(tmp_path))
        wire = _Wire(_reply(content=b"bytes"))

        result = _run({"url": "http://target.test/", "response_mode": "file"}, wire)

        assert result["body"] == str(tmp_path / http_core.FALLBACK_DOWNLOAD_NAME)

    @pytest.mark.parametrize("scheme", ["artifact://", "testdata://"])
    def test_a_wave_side_file_path_is_refused_before_any_exchange(self, scheme):
        wire = _Wire()
        message = (
            f"{scheme} paths are not available on the remote host - "
            "use an absolute or relative path on the remote host"
        )

        with pytest.raises(ValueError, match=f"^{re.escape(message)}$"):
            _run({"response_mode": "file", "file_path": f"{scheme}out.bin"}, wire)

        assert wire.calls == []


_FIRST_EXCHANGE = (
    ("connect.started", 100.0),
    ("connect.complete", 100.01),
    ("tls.started", 100.01),
    ("tls.complete", 100.03),
    ("request.started", 100.03),
    ("headers.complete", 100.08),
    ("body.started", 100.08),
    ("body.complete", 100.1),
)


def _timed(reply: http_core.Reply, *wire: tuple[str, float]) -> http_core.Reply:
    return reply._replace(wire=tuple(wire))


class TestTheTraceTiming:
    """The trace timing breakdown a remote HTTP Block shows, built from its wire moments."""

    def test_one_exchange_gives_each_phase_its_span(self):
        wire = _Wire(_timed(_reply(), *_FIRST_EXCHANGE))

        timing = _run({}, wire)["trace"]["timing"]

        assert timing["connect_ms"] == pytest.approx(10.0, abs=0.01)
        assert timing["tls_ms"] == pytest.approx(20.0, abs=0.01)
        assert timing["first_byte_ms"] == pytest.approx(50.0, abs=0.01)
        assert timing["download_ms"] == pytest.approx(20.0, abs=0.01)
        assert timing["dns_ms"] == pytest.approx(0.0)
        assert timing["total_ms"] >= 0.0

    def test_a_redirect_times_the_first_exchange_and_downloads_to_the_last(self):
        second = (
            ("connect.started", 100.2),
            ("connect.complete", 100.5),
            ("request.started", 100.5),
            ("headers.complete", 100.9),
            ("body.started", 100.9),
            ("body.complete", 101.0),
        )
        wire = _Wire(
            _timed(_moved(302, "/next"), *_FIRST_EXCHANGE),
            _timed(_reply(content=b"landed"), *second),
        )

        timing = _run({}, wire)["trace"]["timing"]

        assert timing["connect_ms"] == pytest.approx(10.0, abs=0.01)
        assert timing["tls_ms"] == pytest.approx(20.0, abs=0.01)
        assert timing["first_byte_ms"] == pytest.approx(50.0, abs=0.01)
        assert timing["download_ms"] == pytest.approx(920.0, abs=0.01)

    def test_a_retry_times_the_first_exchange_and_downloads_to_the_last(self):
        second = (
            ("connect.started", 101.0),
            ("connect.complete", 101.4),
            ("request.started", 101.4),
            ("headers.complete", 101.6),
            ("body.started", 101.6),
            ("body.complete", 101.7),
        )
        wire = _Wire(
            _timed(_reply(503, b"busy", reason="Service Unavailable"), *_FIRST_EXCHANGE),
            _timed(_reply(content=b"ok"), *second),
        )

        result = _run({"retry_count": 1}, wire)

        timing = result["trace"]["timing"]
        assert result["status_code"] == 200
        assert timing["connect_ms"] == pytest.approx(10.0, abs=0.01)
        assert timing["first_byte_ms"] == pytest.approx(50.0, abs=0.01)
        assert timing["download_ms"] == pytest.approx(1620.0, abs=0.01)

    def test_a_complete_moment_before_its_start_gives_zero(self):
        backwards = (
            ("connect.started", 100.05),
            ("connect.complete", 100.0),
            ("tls.started", 100.06),
            ("tls.complete", 100.05),
            ("request.started", 100.09),
            ("headers.complete", 100.07),
            ("body.started", 100.1),
            ("body.complete", 100.08),
        )
        wire = _Wire(_timed(_reply(), *backwards))

        timing = _run({}, wire)["trace"]["timing"]

        assert timing["connect_ms"] == pytest.approx(0.0)
        assert timing["tls_ms"] == pytest.approx(0.0)
        assert timing["first_byte_ms"] == pytest.approx(0.0)
        assert timing["download_ms"] == pytest.approx(0.0)

    def test_a_reply_with_no_wire_moments_gives_zero_spans(self):
        timing = _run({}, _Wire())["trace"]["timing"]

        assert timing["connect_ms"] == pytest.approx(0.0)
        assert timing["tls_ms"] == pytest.approx(0.0)
        assert timing["first_byte_ms"] == pytest.approx(0.0)
        assert timing["download_ms"] == pytest.approx(0.0)


class TestTheHeaderLookup:
    def test_the_last_value_of_a_name_wins_whatever_its_case(self):
        headers = [("Content-Type", "text/plain"), ("content-type", "application/json")]

        assert http_core.header(headers, "CONTENT-TYPE") == "application/json"

    def test_a_missing_header_is_none(self):
        assert http_core.header([("X-Kind", "a")], "Location") is None
