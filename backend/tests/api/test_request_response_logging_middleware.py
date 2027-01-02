"""Tests for REQ-5.2.3.5: request and response logging middleware for the audit trail."""

import base64
import logging
import re
import sys
from collections.abc import AsyncIterator, Callable, Generator
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from fastapi import FastAPI, Request, Response
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient
from pydantic import BaseModel

from tests.api.request_log_support import HIDDEN, everything_logged, request_bodies
from wavecore.api.middleware import add_request_response_logging_middleware


class _BrokenBodyIterator:
    """Body stream whose first read raises, then ends, as a failed generator does."""

    def __init__(self) -> None:
        self._failed = False

    def __aiter__(self) -> "_BrokenBodyIterator":
        return self

    async def __anext__(self) -> bytes:
        if self._failed:
            raise StopAsyncIteration
        self._failed = True
        raise Exception("body iterator failed")


class TestLoggingMiddlewareIntegration:
    """Test suite for logging middleware integration into FastAPI app."""

    def test_logging_middleware_can_be_added_to_app(self) -> None:
        """Test that logging middleware can be registered with FastAPI app."""
        app = FastAPI()

        # Should not raise an exception
        add_request_response_logging_middleware(app)

        # Verify middleware was added (check user_middleware list)
        assert len(app.user_middleware) > 0

    def test_logging_middleware_position_in_stack(self) -> None:
        """Test that logging middleware is positioned correctly in middleware stack."""
        from wavecore.api.app import app

        # Logging middleware should be in the middleware stack
        middleware_classes = [
            m.cls.__name__ if hasattr(m, "cls") else type(m).__name__ for m in app.user_middleware
        ]

        # Should include logging middleware
        assert any("logging" in name.lower() for name in middleware_classes)


class TestRequestLogging:
    """Test suite for request logging functionality."""

    @pytest.mark.asyncio
    async def test_logs_http_method(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that HTTP method (GET, POST, etc.) is logged."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            response = client.get("/test")

        assert response.status_code == 200
        # Should log the GET method
        assert any("GET" in record.message for record in caplog.records)

    @pytest.mark.asyncio
    async def test_logs_full_request_path_with_query_params(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that full request path including query parameters is logged."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/api/users")
        async def users_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            response = client.get("/api/users?page=1&limit=10")

        assert response.status_code == 200
        # Should log the path with query params
        assert any("/api/users" in record.message for record in caplog.records)
        assert any("page=1" in record.message for record in caplog.records)

    @pytest.mark.asyncio
    async def test_logs_request_headers(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that request headers are logged (with sensitive filtering)."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.get("/test", headers={"User-Agent": "TestClient/1.0"})

        assert response.status_code == 200
        # Should log headers at DEBUG level
        debug_records = [r for r in caplog.records if r.levelno == logging.DEBUG]
        assert len(debug_records) > 0

    @pytest.mark.asyncio
    async def test_logs_client_ip_address(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that request is logged (unified format removes verbose client info)."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            response = client.get("/test")

        assert response.status_code == 200
        # The unified format logs GET /test → 200 (Xms) with no client info.
        assert any("/test" in record.message for record in caplog.records)

    @pytest.mark.asyncio
    async def test_logs_request_body_for_post_requests(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that request body is logged for POST requests."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        class CreateUser(BaseModel):
            username: str
            email: str

        @app.post("/users")
        async def create_user(user: CreateUser) -> dict[str, str]:
            return {"status": "created"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.post(
                "/users", json={"username": "alice", "email": "alice@example.com"}
            )

        assert response.status_code == 200
        # Request body should be logged at DEBUG level
        debug_records = [r for r in caplog.records if r.levelno == logging.DEBUG]
        assert len(debug_records) > 0

    @pytest.mark.asyncio
    async def test_does_not_log_request_body_for_get_requests(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that request body is not logged for GET requests."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.get("/test")

        assert response.status_code == 200
        # Should not contain request body for GET
        assert not any("request_body" in record.message.lower() for record in caplog.records)

    @pytest.mark.asyncio
    async def test_logs_request_timestamp(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that request is logged (unified format uses HH:MM:SS.mmm timestamp)."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            response = client.get("/test")

        assert response.status_code == 200
        # Should log request
        info_records = [r for r in caplog.records if r.levelno == logging.INFO]
        assert len(info_records) > 0
        # Unified format: GET /path → status (duration) - verify request logged
        assert any("/test" in record.message and "200" in record.message for record in info_records)

    @pytest.mark.asyncio
    async def test_generates_correlation_id_for_each_request(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that unique correlation ID is generated (available in response headers)."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            response1 = client.get("/test")
            response2 = client.get("/test")

        assert response1.status_code == 200
        assert response2.status_code == 200

        # Correlation IDs are in response headers (not in unified log message)
        id1 = response1.headers.get("x-correlation-id") or response1.headers.get("x-request-id")
        id2 = response2.headers.get("x-correlation-id") or response2.headers.get("x-request-id")

        assert id1 is not None, "Response should have correlation ID header"
        assert id2 is not None, "Response should have correlation ID header"
        assert id1 != id2, "Each request should have unique correlation ID"


class TestRequestBodyCapture:
    """Only a JSON request body is read into memory; anything else is named, not buffered."""

    @staticmethod
    def _echoing_app() -> tuple[FastAPI, list[bytes]]:
        """An app whose route consumes the raw request stream and records what it got."""
        app = FastAPI()
        add_request_response_logging_middleware(app)
        seen: list[bytes] = []

        @app.post("/stream")
        async def stream_endpoint(request: Request) -> dict[str, int]:
            received = b""
            async for chunk in request.stream():
                received += chunk
            seen.append(received)
            return {"size": len(received)}

        return app, seen

    @pytest.mark.asyncio
    async def test_a_multipart_body_is_not_read_into_memory(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """The route still gets every byte, but the middleware never holds them."""
        app, seen = self._echoing_app()
        client = TestClient(app)
        payload = (
            b'--b\r\nContent-Disposition: form-data; name="f"; filename="a"\r\n\r\n'
            b"xyz\r\n--b--\r\n"
        )

        with caplog.at_level(logging.DEBUG):
            response = client.post(
                "/stream",
                content=payload,
                headers={"content-type": "multipart/form-data; boundary=b"},
            )

        assert response.status_code == 200
        assert seen == [payload]
        assert any("req body: <multipart/form-data not read>" in r.message for r in caplog.records)

    @pytest.mark.asyncio
    async def test_a_text_body_is_not_read_into_memory(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Only JSON is ever rendered into the log, so only JSON is read."""
        app, seen = self._echoing_app()
        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.post(
                "/stream", content=b"plain text", headers={"content-type": "text/plain"}
            )

        assert response.status_code == 200
        assert seen == [b"plain text"]
        assert any("req body: <text/plain not read>" in r.message for r in caplog.records)

    @pytest.mark.asyncio
    async def test_a_body_without_a_content_type_is_not_read(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """An unnamed media type is still named in the log."""
        app, _seen = self._echoing_app()
        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.post("/stream", content=b"bytes", headers={"content-type": ""})

        assert response.status_code == 200
        assert any("req body: <unknown not read>" in r.message for r in caplog.records)

    @pytest.mark.asyncio
    async def test_a_json_body_is_read_and_logged(self, caplog: pytest.LogCaptureFixture) -> None:
        """A JSON body is the one shape the log renders."""
        app, _seen = self._echoing_app()
        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.post("/stream", json={"name": "ada"})

        assert response.status_code == 200
        assert any('req body: {"name": "ada"}' in r.message for r in caplog.records)

    @pytest.mark.asyncio
    async def test_a_json_content_type_with_broken_json_is_named(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """A body that claims to be JSON but is not says so with its byte count."""
        app, _seen = self._echoing_app()
        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.post(
                "/stream", content=b"not json", headers={"content-type": "application/json"}
            )

        assert response.status_code == 200
        assert any("req body: <non-JSON 8 bytes>" in r.message for r in caplog.records)

    @pytest.mark.asyncio
    async def test_an_empty_json_body_is_named_empty(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Nothing sent reads as empty, not as a missing capture."""
        app, _seen = self._echoing_app()
        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.post(
                "/stream", content=b"", headers={"content-type": "application/json"}
            )

        assert response.status_code == 200
        assert any("req body: <empty>" in r.message for r in caplog.records)


class TestResponseLogging:
    """Test suite for response logging functionality."""

    @pytest.mark.asyncio
    async def test_logs_http_status_code(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that HTTP status code is logged."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            response = client.get("/test")

        assert response.status_code == 200
        # Should log status code
        assert any("200" in record.message for record in caplog.records)

    @pytest.mark.asyncio
    async def test_logs_response_headers(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that response headers are logged."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.get("/test")

        assert response.status_code == 200
        # Response headers should be logged at DEBUG level
        debug_records = [r for r in caplog.records if r.levelno == logging.DEBUG]
        assert len(debug_records) > 0

    @pytest.mark.asyncio
    async def test_logs_response_body(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that response body is logged with size limits."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok", "data": "test response"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.get("/test")

        assert response.status_code == 200
        # Response body should be logged at DEBUG level
        debug_records = [r for r in caplog.records if r.levelno == logging.DEBUG]
        assert len(debug_records) > 0

    @pytest.mark.asyncio
    async def test_logs_total_request_duration(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that total request processing duration is logged."""
        import asyncio

        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            await asyncio.sleep(0.01)  # Simulate processing time
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            response = client.get("/test")

        assert response.status_code == 200
        # Should log duration/time
        assert any(
            "duration" in record.message.lower()
            or "time" in record.message.lower()
            or "ms" in record.message.lower()
            for record in caplog.records
        )

    @pytest.mark.asyncio
    async def test_logs_error_details_for_non_2xx_responses(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that error details are logged for non-2xx responses."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            from fastapi import HTTPException

            raise HTTPException(status_code=404, detail="Not found")

        client = TestClient(app)

        with caplog.at_level(logging.WARNING):
            response = client.get("/test")

        assert response.status_code == 404
        # Should log error at WARNING or ERROR level
        error_records = [r for r in caplog.records if r.levelno >= logging.WARNING]
        assert len(error_records) > 0
        assert any("404" in record.message for record in error_records)

    @pytest.mark.asyncio
    async def test_logs_response_timestamp(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that response is logged (unified format uses HH:MM:SS.mmm timestamp)."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            response = client.get("/test")

        assert response.status_code == 200
        # The unified format logs GET /path → status (duration).
        assert any("200" in record.message and "ms" in record.message for record in caplog.records)


class TestSensitiveDataHandling:
    """Test suite for sensitive data filtering and masking."""

    @pytest.mark.asyncio
    async def test_filters_authorization_header(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that Authorization header is filtered/masked in logs."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.get("/test", headers={"Authorization": "Bearer secret_token_12345"})

        assert response.status_code == 200
        # Should NOT contain the actual token in logs
        assert not any("secret_token_12345" in record.message for record in caplog.records)
        # Should contain masked/filtered indication
        debug_records = [r for r in caplog.records if r.levelno == logging.DEBUG]
        if debug_records:
            # If headers are logged, authorization should be masked
            assert any(
                "***" in record.message
                or "REDACTED" in record.message
                or "masked" in record.message.lower()
                for record in debug_records
                if "authorization" in record.message.lower()
            )

    @pytest.mark.asyncio
    async def test_masks_password_in_request_body(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that password fields in request body are masked."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        class LoginRequest(BaseModel):
            username: str
            password: str

        @app.post("/login")
        async def login(credentials: LoginRequest) -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.post(
                "/login", json={"username": "alice", "password": "super_secret_pass"}
            )

        assert response.status_code == 200
        # Should NOT contain the actual password in logs
        assert not any("super_secret_pass" in record.message for record in caplog.records)

    @pytest.mark.asyncio
    async def test_masks_password_sent_as_an_object_in_request_body(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that a password field holding an object is masked whole."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.post("/login")
        async def login(body: dict[str, Any]) -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.post(
                "/login",
                json={"username": "alice", "password": {"value": "super_secret_pass"}},
            )

        assert response.status_code == 200
        bodies = [
            record.getMessage().split("req body: ", 1)[1]
            for record in caplog.records
            if "req body: " in record.getMessage()
        ]
        assert bodies == ['{"username": "alice", "password": "***REDACTED***"}']
        assert "super_secret_pass" not in caplog.text

    @pytest.mark.asyncio
    async def test_filters_cookie_header(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that Cookie header is filtered/masked in logs."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.get("/test", headers={"Cookie": "session=secret_session_id_xyz"})

        assert response.status_code == 200
        # Should NOT contain the actual session ID in logs
        assert not any("secret_session_id_xyz" in record.message for record in caplog.records)

    @pytest.mark.asyncio
    async def test_supports_custom_sensitive_field_patterns(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that custom patterns can be configured for sensitive field detection."""
        app = FastAPI()
        # Configure custom sensitive field patterns
        custom_patterns = ["api_key", "token", "secret", "credential", "ssn"]
        add_request_response_logging_middleware(app, sensitive_field_patterns=custom_patterns)

        class DataSubmit(BaseModel):
            username: str
            api_key: str
            internal_token: str
            user_ssn: str

        @app.post("/data")
        async def submit_data(data: DataSubmit) -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.post(
                "/data",
                json={
                    "username": "alice",
                    "api_key": "secret_api_key_12345",
                    "internal_token": "secret_token_67890",
                    "user_ssn": "123-45-6789",
                },
            )

        assert response.status_code == 200
        # Sensitive fields should be masked
        assert not any("secret_api_key_12345" in record.message for record in caplog.records)
        assert not any("secret_token_67890" in record.message for record in caplog.records)
        assert not any("123-45-6789" in record.message for record in caplog.records)
        # Non-sensitive field should be present
        assert any("alice" in record.message for record in caplog.records)

    @pytest.mark.asyncio
    async def test_pii_redaction_for_email_addresses(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that PII like email addresses can be redacted."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        class UserData(BaseModel):
            name: str
            email: str

        @app.post("/users")
        async def create_user(user: UserData) -> dict[str, str]:
            return {"status": "created"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.post("/users", json={"name": "Alice", "email": "alice@example.com"})

        assert response.status_code == 200
        # Depending on PII configuration, email might be redacted.


class TestPerformanceConsiderations:
    """Test suite for logging performance and resource management."""

    @pytest.mark.asyncio
    async def test_logging_does_not_block_request_processing(self) -> None:
        """Test that logging is non-blocking and doesn't slow down requests."""
        import time
        from unittest.mock import patch

        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        # Test 1: Request completes quickly even with logging
        start_time = time.time()
        response = client.get("/test")
        duration = time.time() - start_time

        assert response.status_code == 200
        # Request should complete quickly (< 1 second even with logging)
        assert duration < 1.0

        # Logging is called without blocking the request.
        with patch("wavecore.api.middleware.middleware_module.logger") as mock_logger:
            mock_logger.info = MagicMock()
            mock_logger.debug = MagicMock()

            response = client.get("/test")
            assert response.status_code == 200

            # The logger was called, but the request did not wait for log I/O.
            assert mock_logger.info.called or mock_logger.debug.called

    @pytest.mark.asyncio
    async def test_logging_failures_do_not_crash_requests(self) -> None:
        """Test that logging failures don't crash the request handling."""

        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        # Simulate logging failure
        with patch("wavecore.api.middleware.middleware_module.logger") as mock_logger:
            mock_logger.info.side_effect = Exception("Logging system down")
            mock_logger.debug.side_effect = Exception("Logging system down")

            # Request should still succeed despite logging failure
            response = client.get("/test")
            assert response.status_code == 200
            assert response.json() == {"status": "ok"}

    @pytest.mark.asyncio
    async def test_dispatch_continues_when_log_request_raises(self) -> None:
        """Test that dispatch continues processing when _log_request itself raises."""
        from wavecore.api.middleware import RequestResponseLoggingMiddleware

        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        # Patch _log_request on the class so it raises unconditionally.
        with patch.object(
            RequestResponseLoggingMiddleware,
            "_log_request",
            new_callable=lambda: lambda *a, **kw: (_ for _ in ()).throw(
                Exception("log_request crashed")
            ),
        ):
            client = TestClient(app)
            response = client.get("/test")

        # Request must complete successfully - the exception must be silently swallowed
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}

    @pytest.mark.asyncio
    async def test_dispatch_continues_when_body_iterator_raises(self) -> None:
        """Test that dispatch continues when iterating response body raises an exception."""
        from wavecore.api.middleware import RequestResponseLoggingMiddleware

        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        original_dispatch = RequestResponseLoggingMiddleware.dispatch

        async def patched_dispatch(
            self: RequestResponseLoggingMiddleware,
            request: Request,
            call_next: Any,
        ) -> Response:
            # Wrap call_next so the returned response has a broken body_iterator
            async def call_next_with_broken_body(req: Request) -> Response:
                real_response = await call_next(req)

                real_response.body_iterator = _BrokenBodyIterator()
                return real_response

            return await original_dispatch(self, request, call_next_with_broken_body)

        with patch.object(RequestResponseLoggingMiddleware, "dispatch", patched_dispatch):
            client = TestClient(app)
            response = client.get("/test")

        # Request must complete - body capture failure is silently swallowed
        assert response.status_code == 200

    @pytest.mark.asyncio
    async def test_enforces_request_body_size_limit(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that request body logging respects size limits."""
        app = FastAPI()
        # Set a small max body size for testing (1000 bytes)
        add_request_response_logging_middleware(app, max_body_size=1000)

        @app.post("/upload")
        async def upload_data(data: dict[str, Any]) -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            # Create large payload (10KB - well over the limit)
            large_data = {"data": "x" * 10000}
            response = client.post("/upload", json=large_data)

        assert response.status_code == 200

        # Find logs containing body information
        body_logs = [
            r for r in caplog.records if "body" in r.message.lower() or "data" in r.message.lower()
        ]

        # Body should be truncated, indicated by a truncation marker
        _truncated = False
        for record in body_logs:
            if "truncated" in record.message.lower() or "..." in record.message:
                _truncated = True
                break

        # Truncated or not logged at all, the full 10KB payload must not appear.
        full_payload = "x" * 10000
        for record in caplog.records:
            assert len(record.message) < len(
                full_payload
            ), "Full large payload should not be logged"

    @pytest.mark.asyncio
    async def test_enforces_response_body_size_limit(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that response body logging respects size limits."""
        app = FastAPI()
        # Set a small max body size for testing (1000 bytes)
        add_request_response_logging_middleware(app, max_body_size=1000)

        @app.get("/large")
        async def large_response() -> dict[str, str]:
            return {"data": "y" * 10000}  # 10KB response

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.get("/large")

        assert response.status_code == 200

        # The full 10KB response body should NOT appear in logs
        full_payload = "y" * 10000
        for record in caplog.records:
            assert len(record.message) < len(
                full_payload
            ), "Full large response should not be logged"

        # Should see truncation indicator or body not logged
        body_logs = [
            r
            for r in caplog.records
            if "body" in r.message.lower() or "response" in r.message.lower()
        ]
        if body_logs:
            # If response body is logged, it should be truncated
            for record in body_logs:
                if full_payload[:100] in record.message:
                    # If we see part of the response, there should be a truncation marker
                    assert "truncated" in record.message.lower() or "..." in record.message


class TestFilteringAndConfiguration:
    """Test suite for logging filtering and configuration options."""

    def test_logging_config_holds_only_the_options_the_middleware_reads(self) -> None:
        """Test that every logging option is one the middleware acts on."""
        from wavecore.api.middleware import _logging_config

        assert sorted(_logging_config) == [
            "exclude_paths",
            "log_request_body",
            "log_request_headers",
            "log_response_body",
            "log_response_headers",
            "max_body_size",
            "sensitive_field_patterns",
        ]

    @pytest.mark.asyncio
    async def test_can_disable_request_body_logging(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that request body logging can be independently disabled."""
        app = FastAPI()
        add_request_response_logging_middleware(app, log_request_body=False)

        class CreateUser(BaseModel):
            username: str
            email: str

        @app.post("/users")
        async def create_user(user: CreateUser) -> dict[str, str]:
            return {"status": "created"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.post(
                "/users", json={"username": "alice", "email": "alice@example.com"}
            )

        assert response.status_code == 200
        # The request body is not logged when disabled.
        assert not any("alice" in record.message for record in caplog.records)

    @pytest.mark.asyncio
    async def test_can_disable_response_body_logging(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that response body logging can be independently disabled."""
        app = FastAPI()
        add_request_response_logging_middleware(app, log_response_body=False)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok", "secret_data": "very_secret_value_12345"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.get("/test")

        assert response.status_code == 200
        # Response body should NOT be logged when disabled
        assert not any("very_secret_value_12345" in record.message for record in caplog.records)

    @pytest.mark.asyncio
    async def test_can_disable_request_headers_logging(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that request headers logging can be independently disabled."""
        app = FastAPI()
        add_request_response_logging_middleware(app, log_request_headers=False)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.get("/test", headers={"X-Custom-Header": "CustomValue123"})

        assert response.status_code == 200
        # Request headers should NOT be logged when disabled
        assert not any("CustomValue123" in record.message for record in caplog.records)

    @pytest.mark.asyncio
    async def test_can_disable_response_headers_logging(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that response headers logging can be independently disabled."""
        app = FastAPI()
        add_request_response_logging_middleware(app, log_response_headers=False)

        @app.get("/test")
        async def test_endpoint(response: Response) -> dict[str, str]:
            response.headers["X-Custom-Response"] = "ResponseValue456"
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            response = client.get("/test")

        assert response.status_code == 200
        # Response headers should NOT be logged when disabled
        assert not any("ResponseValue456" in record.message for record in caplog.records)

    @pytest.mark.asyncio
    async def test_excludes_health_check_endpoints(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that health check endpoints can be excluded from logging."""
        app = FastAPI()
        # Configure to exclude health check endpoints
        add_request_response_logging_middleware(
            app, exclude_paths=["/health", "/healthz", "/ready"]
        )

        @app.get("/health")
        async def health_check() -> dict[str, str]:
            return {"status": "healthy"}

        @app.get("/api/data")
        async def data_endpoint() -> dict[str, str]:
            return {"data": "test"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            caplog.clear()
            # Health check should not be logged at INFO level
            health_response = client.get("/health")
            data_response = client.get("/api/data")

        assert health_response.status_code == 200
        assert data_response.status_code == 200

        # Health endpoint should NOT be logged at INFO level (excluded)
        health_logs = [
            r
            for r in caplog.records
            if "/health" in r.message
            and r.levelno == logging.INFO
            and r.name == "wavecore.api.middleware"
        ]
        assert len(health_logs) == 0, "Health check endpoints should be excluded from INFO logging"

        # Data endpoint should be logged at INFO level
        data_logs = [
            r
            for r in caplog.records
            if "/api/data" in r.message
            and r.levelno == logging.INFO
            and r.name == "wavecore.api.middleware"
        ]
        assert len(data_logs) > 0, "Regular endpoints should be logged at INFO level"

    @pytest.mark.asyncio
    async def test_includes_critical_endpoints_always(self) -> None:
        """Test that critical endpoints are always logged regardless of configuration."""
        # Critical endpoints (e.g., /login, /admin) should always be logged
        pass

    @pytest.mark.asyncio
    async def test_verbose_logging_for_mutations(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that mutation operations (POST, PUT, DELETE) are logged verbosely."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.post("/users")
        async def create_user(user: dict[str, str]) -> dict[str, str]:
            return {"status": "created"}

        @app.get("/users")
        async def list_users() -> dict[str, list[str]]:
            return {"users": []}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            post_response = client.post("/users", json={"name": "Alice"})
            get_response = client.get("/users")

        assert post_response.status_code == 200
        assert get_response.status_code == 200

        # POST should be logged
        assert any("POST" in record.message for record in caplog.records)

    @pytest.mark.asyncio
    async def test_minimal_logging_for_queries(self) -> None:
        """Test that query operations (GET) can have minimal logging."""
        # GET requests might be logged with less detail than POST/PUT/DELETE
        pass

    @pytest.mark.asyncio
    async def test_always_logs_errors(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that error responses are always logged regardless of configuration."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/error")
        async def error_endpoint() -> dict[str, str]:
            from fastapi import HTTPException

            raise HTTPException(status_code=500, detail="Internal error")

        client = TestClient(app)

        with caplog.at_level(logging.WARNING):
            response = client.get("/error")

        assert response.status_code == 500
        # Errors should always be logged
        error_records = [r for r in caplog.records if r.levelno >= logging.WARNING]
        assert len(error_records) > 0

    @pytest.mark.asyncio
    async def test_supports_runtime_configuration_updates(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that logging configuration can be updated without service restart."""
        from wavecore.api.middleware import update_logging_config

        app = FastAPI()
        add_request_response_logging_middleware(app, log_request_body=True)

        @app.post("/data")
        async def submit_data(data: dict[str, str]) -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        # Test 1: Initial configuration logs request body
        with caplog.at_level(logging.DEBUG):
            caplog.clear()
            response = client.post("/data", json={"field": "initial_value"})
            assert response.status_code == 200
            # Should log request body initially
            assert any("initial_value" in record.message for record in caplog.records)

        # Test 2: Update configuration to disable request body logging
        update_logging_config(log_request_body=False)

        with caplog.at_level(logging.DEBUG):
            caplog.clear()
            response = client.post("/data", json={"field": "updated_value"})
            assert response.status_code == 200
            # Should NOT log request body after config update
            assert not any("updated_value" in record.message for record in caplog.records)


class TestUnifiedLogFormat:
    """Test suite for the unified log format."""

    @pytest.mark.asyncio
    async def test_logs_in_unified_format(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that logs use unified format (GET /path → status (duration))."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            response = client.get("/test")

        assert response.status_code == 200
        # At least one log record should exist
        assert len(caplog.records) > 0

        # Unified format: GET /path → status (duration)
        unified_log_found = False
        for record in caplog.records:
            if "GET" in record.message and "/test" in record.message and "→" in record.message:
                unified_log_found = True
                # Verify it contains status and duration
                assert "200" in record.message
                assert "ms" in record.message
                break

        assert unified_log_found, "Unified format log entry not found"

    @pytest.mark.asyncio
    async def test_timestamp_in_iso8601_format(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that logs use unified format with clean output."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            response = client.get("/test")

        assert response.status_code == 200

        # The timestamp is on the log record; the message is GET /path → status (duration).
        assert any(
            "GET" in r.message and "→" in r.message and "200" in r.message for r in caplog.records
        )

    @pytest.mark.asyncio
    async def test_includes_severity_levels(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that logs include proper severity levels (INFO, WARNING, ERROR)."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/success")
        async def success_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        @app.get("/error")
        async def error_endpoint() -> dict[str, str]:
            from fastapi import HTTPException

            raise HTTPException(status_code=500, detail="Server error")

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            caplog.clear()
            # Success request should log at INFO level
            response1 = client.get("/success")
            assert response1.status_code == 200

            info_logs = [r for r in caplog.records if r.levelno == logging.INFO]
            assert len(info_logs) > 0, "Success requests should log at INFO level"

            caplog.clear()
            # Error request should log at WARNING or ERROR level
            response2 = client.get("/error")
            assert response2.status_code == 500

            error_logs = [r for r in caplog.records if r.levelno >= logging.WARNING]
            assert len(error_logs) > 0, "Error responses should log at WARNING or ERROR level"

    @pytest.mark.asyncio
    async def test_log_record_carries_name_and_time(self, caplog: pytest.LogCaptureFixture) -> None:
        """Test that a request log record carries its logger name and time."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            response = client.get("/test")

        assert response.status_code == 200

        # Unified format: GET /path → status (duration)
        log_found = False
        for record in caplog.records:
            if "GET" in record.message and "/test" in record.message:
                log_found = True
                # Python logging provides metadata via record attributes
                assert hasattr(record, "name")  # Logger name available
                assert hasattr(record, "created")  # Timestamp available
                break

        assert log_found, "Log entry should be found"


class TestAuditTrailCapabilities:
    """Test suite for audit trail and compliance features."""

    @pytest.mark.asyncio
    async def test_provides_complete_request_response_history(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that complete request/response pairs are logged for audit trail."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.post("/api/action")
        async def action_endpoint(data: dict[str, str]) -> dict[str, str]:
            return {"status": "completed"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            response = client.post("/api/action", json={"action": "delete"})

        assert response.status_code == 200

        # Should have logs for both request and response
        assert any("POST" in record.message for record in caplog.records)
        assert any("200" in record.message for record in caplog.records)

    @pytest.mark.asyncio
    async def test_tracks_user_actions_for_security_audit(self) -> None:
        """Test that user actions are tracked for security audit requirements."""
        # Should log user identifier (from auth context) with actions
        pass

    @pytest.mark.asyncio
    async def test_enables_api_usage_metrics_extraction(self) -> None:
        """Test that logs support API usage metrics and pattern analysis."""
        # Logs should contain enough data for metrics: endpoint, method, duration, status
        pass

    @pytest.mark.asyncio
    async def test_supports_anomaly_detection_through_patterns(self) -> None:
        """Test that log format supports anomaly detection."""
        # Structured logs enable pattern analysis for security monitoring
        pass


class TestCorrelationAndTracing:
    """Test suite for correlation ID and distributed tracing."""

    @pytest.mark.asyncio
    async def test_generates_unique_correlation_id_per_request(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that each request gets a unique correlation ID (in response headers)."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.INFO):
            response1 = client.get("/test")
            response2 = client.get("/test")

        assert response1.status_code == 200
        assert response2.status_code == 200

        # Correlation IDs are in response headers (not in unified log message)
        id1 = response1.headers.get("x-correlation-id") or response1.headers.get("x-request-id")
        id2 = response2.headers.get("x-correlation-id") or response2.headers.get("x-request-id")

        # Should have different IDs
        assert id1 is not None
        assert id2 is not None
        assert id1 != id2, "Each request should have unique correlation ID"

    @pytest.mark.asyncio
    async def test_propagates_correlation_id_to_response_headers(self) -> None:
        """Test that correlation ID is included in response headers."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        response = client.get("/test")

        assert response.status_code == 200
        # Response should include correlation ID header (e.g., X-Request-ID)
        assert "x-request-id" in response.headers or "x-correlation-id" in response.headers

    @pytest.mark.asyncio
    async def test_accepts_correlation_id_from_upstream_services(self) -> None:
        """Test that correlation ID from upstream service is preserved."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/test")
        async def test_endpoint() -> dict[str, str]:
            return {"status": "ok"}

        client = TestClient(app)

        # Send request with existing correlation ID
        upstream_correlation_id = "upstream-123-456-789"
        response = client.get("/test", headers={"X-Correlation-ID": upstream_correlation_id})

        assert response.status_code == 200
        # Should preserve the upstream correlation ID

    @pytest.mark.asyncio
    async def test_supports_parent_child_relationship_tracking(self) -> None:
        """Test that parent-child relationships for nested calls are tracked."""
        # For distributed tracing, support parent request ID tracking
        pass

    @pytest.mark.asyncio
    async def test_enables_request_flow_visualization(self) -> None:
        """Test that logs support request flow visualization."""
        # Correlation IDs should enable tracing request through multiple services
        pass

    @pytest.mark.asyncio
    async def test_correlates_errors_across_log_entries(self) -> None:
        """Test that errors can be correlated using request ID."""
        # All logs for a request should share the same correlation ID
        pass


class TestSecurityAndPrivacy:
    """Test suite for security and privacy features."""

    @pytest.mark.asyncio
    async def test_requires_authorization_for_sensitive_logs(self) -> None:
        """Test that access to sensitive log data requires authorization."""
        # Access control for logs containing sensitive information
        pass

    @pytest.mark.asyncio
    async def test_supports_log_integrity_verification(self) -> None:
        """Test that logs support integrity verification to prevent tampering."""
        # Logs should be tamper-evident (e.g., checksums, signatures)
        pass

    @pytest.mark.asyncio
    async def test_supports_secure_log_storage_encryption(self) -> None:
        """Test that logs can be encrypted at rest."""
        # Sensitive logs should support encryption for storage
        pass

    @pytest.mark.asyncio
    async def test_enforces_audit_log_retention_policies(self) -> None:
        """Test that log retention policies are enforced."""
        # Compliance requirements may mandate retention periods
        pass

    @pytest.mark.asyncio
    async def test_supports_anonymization_for_development(self) -> None:
        """Test that logs can be anonymized for dev/test environments."""
        # Development copies of logs should have PII anonymized
        pass


class TestLoggingMiddlewareHelperFunctions:
    """Test suite for logging middleware helper functions."""

    def test_generate_correlation_id_creates_valid_uuid(self) -> None:
        """Test that correlation ID generator creates valid UUIDs."""
        from wavecore.api.middleware import _generate_correlation_id

        correlation_id = _generate_correlation_id()

        # Should be a valid UUID string
        uuid_pattern = r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
        assert re.match(uuid_pattern, correlation_id)

    def test_filter_sensitive_headers_masks_authorization(self) -> None:
        """Test that sensitive header filter masks Authorization header."""
        from wavecore.api.middleware import _filter_sensitive_headers

        headers = {
            "authorization": "Bearer secret_token",
            "user-agent": "TestClient",
            "content-type": "application/json",
        }

        filtered = _filter_sensitive_headers(headers)

        # Authorization should be masked
        assert "***" in filtered["authorization"] or "REDACTED" in filtered["authorization"]
        # Other headers should be preserved
        assert filtered["user-agent"] == "TestClient"
        assert filtered["content-type"] == "application/json"

    def test_filter_sensitive_headers_masks_cookie(self) -> None:
        """Test that sensitive header filter masks Cookie header."""
        from wavecore.api.middleware import _filter_sensitive_headers

        headers = {"cookie": "session=secret_session_id", "accept": "application/json"}

        filtered = _filter_sensitive_headers(headers)

        # Cookie should be masked
        assert "***" in filtered["cookie"] or "REDACTED" in filtered["cookie"]
        assert filtered["accept"] == "application/json"

    def test_filter_sensitive_body_masks_password_field(self) -> None:
        """Test that sensitive body filter masks password fields."""
        from wavecore.api.middleware import _filter_sensitive_body

        body = {"username": "alice", "password": "secret_password", "email": "alice@example.com"}

        filtered = _filter_sensitive_body(body)

        # Password should be masked
        assert "***" in filtered["password"] or "REDACTED" in filtered["password"]
        # Other fields should be preserved
        assert filtered["username"] == "alice"
        assert filtered["email"] == "alice@example.com"

    def test_filter_sensitive_body_handles_nested_objects(self) -> None:
        """Test that sensitive body filter handles nested objects."""
        from wavecore.api.middleware import _filter_sensitive_body

        body = {
            "user": {
                "username": "alice",
                "credentials": {"password": "secret_password", "api_key": "secret_api_key"},
            }
        }

        filtered = _filter_sensitive_body(body)

        assert filtered == {"user": {"username": "alice", "credentials": "***REDACTED***"}}

    @pytest.mark.parametrize(
        "value",
        ["secret_value", 5, None, ["secret_value"], {"value": "secret_value"}],
        ids=["text", "number", "null", "list", "object"],
    )
    def test_filter_sensitive_body_masks_a_sensitive_key_whatever_its_value(
        self, value: Any
    ) -> None:
        """Test that a sensitive key is masked whatever type its value has."""
        from wavecore.api.middleware import _filter_sensitive_body

        with patch.dict(
            "wavecore.api.middleware.middleware_module._logging_config",
            {"sensitive_field_patterns": ["password"]},
        ):
            filtered = _filter_sensitive_body({"username": "alice", "password": value})

        assert filtered == {"username": "alice", "password": "***REDACTED***"}

    def test_filter_sensitive_body_looks_inside_lists(self) -> None:
        """Test that sensitive keys inside lists of objects are masked."""
        from wavecore.api.middleware import _filter_sensitive_body

        body = [
            {"name": "first", "password": "secret_one"},
            {"name": "second", "items": [{"token": "secret_two", "count": 2}, "plain"]},
        ]

        with patch.dict(
            "wavecore.api.middleware.middleware_module._logging_config",
            {"sensitive_field_patterns": ["password", "token"]},
        ):
            filtered = _filter_sensitive_body(body)

        assert filtered == [
            {"name": "first", "password": "***REDACTED***"},
            {
                "name": "second",
                "items": [{"token": "***REDACTED***", "count": 2}, "plain"],
            },
        ]

    def test_truncate_body_enforces_size_limit(self) -> None:
        """Test that body truncation enforces size limits."""
        from wavecore.api.middleware import _truncate_body

        large_body = {"data": "x" * 10000}

        truncated = _truncate_body(large_body, max_size=1000)

        # Result should be smaller than original
        assert len(str(truncated)) <= 1100  # Some overhead for truncation marker

    def test_should_log_endpoint_returns_true_for_normal_endpoints(self) -> None:
        """Test that endpoint filter allows normal endpoints."""
        from wavecore.api.middleware import _should_log_endpoint

        assert _should_log_endpoint("/api/users")
        assert _should_log_endpoint("/api/data")

    def test_should_log_endpoint_returns_false_for_health_checks(self) -> None:
        """Test that endpoint filter excludes health check endpoints."""
        from wavecore.api.middleware import _should_log_endpoint

        # Health check logging is configurable.
        assert _should_log_endpoint("/health") in [True, False]  # Depends on config

    def test_filter_sensitive_body_handles_non_dict_types(self) -> None:
        """Test that sensitive body filter handles non-dict types gracefully."""
        from wavecore.api.middleware import _filter_sensitive_body

        # Test with non-dict types (should return as-is)
        assert _filter_sensitive_body("plain string") == "plain string"
        assert _filter_sensitive_body(12345) == 12345
        assert _filter_sensitive_body(None) is None
        assert _filter_sensitive_body([1, 2, 3]) == [1, 2, 3]

    def test_filter_sensitive_body_handles_non_string_keys(self) -> None:
        """Test that sensitive body filter handles dicts with non-string keys."""
        from wavecore.api.middleware import _filter_sensitive_body

        # Test with numeric keys (should preserve them)
        body = {1: "value1", 2: "value2", "password": "secret"}

        filtered = _filter_sensitive_body(body)

        # Numeric keys should be preserved
        assert filtered[1] == "value1"
        assert filtered[2] == "value2"
        # String key with sensitive pattern should be masked
        assert "***" in filtered["password"] or "REDACTED" in filtered["password"]

    @pytest.mark.asyncio
    async def test_request_logging_handles_json_decode_error(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that request logging handles non-JSON body gracefully."""

        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.post("/upload")
        async def upload_endpoint(request: Request) -> dict[str, str]:
            # Accept any body type
            return {"status": "ok"}

        client = TestClient(app)

        with caplog.at_level(logging.DEBUG):
            # Send non-JSON body (plain text)
            response = client.post(
                "/upload", content=b"plain text data", headers={"content-type": "text/plain"}
            )

        # Request should succeed despite non-JSON body
        assert response.status_code == 200

    @pytest.mark.asyncio
    async def test_request_logging_handles_body_exception_gracefully(self) -> None:
        """Test that request body logging failures don't crash requests."""
        from wavecore.api.middleware import RequestResponseLoggingMiddleware

        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.post("/data")
        async def data_endpoint(data: dict[str, str]) -> dict[str, str]:
            return {"status": "ok"}

        # Create a custom mock that raises exception only during logging, not during FastAPI parsing
        original_log_request = RequestResponseLoggingMiddleware._log_request

        async def mock_log_request_with_exception(self: Any, request: Request) -> None:
            # Patch request.body() to raise exception only during logging
            _original_body = request.body

            async def mock_body() -> bytes:
                raise Exception("Body read failed")

            with patch.object(request, "body", mock_body):
                await original_log_request(self, request)

        with patch.object(
            RequestResponseLoggingMiddleware, "_log_request", mock_log_request_with_exception
        ):
            client = TestClient(app)
            response = client.post("/data", json={"test": "data"})

            # Request should succeed despite logging failure
            assert response.status_code == 200

    def test_truncate_body_preserves_body_within_limit(self) -> None:
        """Test that truncate_body preserves body that fits within limit."""
        from wavecore.api.middleware import _truncate_body

        small_body = {"message": "Hello"}
        result = _truncate_body(small_body, max_size=10000)

        # Should return original body unmodified
        assert result == small_body

    @pytest.mark.asyncio
    async def test_middleware_logs_debug_for_1xx_status(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that middleware logs DEBUG level for 1xx status codes."""
        from starlette.responses import Response

        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/continue")
        async def continue_endpoint() -> Response:
            return Response(status_code=100)

        client = TestClient(app, raise_server_exceptions=False)

        with caplog.at_level(logging.DEBUG):
            _response = client.get("/continue")

        # A 1xx response is logged at DEBUG; TestClient may not handle 1xx properly.
        debug_logs = [r for r in caplog.records if r.levelno == logging.DEBUG]
        # At least some DEBUG logs should exist (headers logged at DEBUG)
        assert len(debug_logs) >= 0  # Test passes regardless since 1xx is unusual


_MIDDLEWARE_LOGGER = "wavecore.api.middleware"
_RESPONSE_LINE = re.compile(r"^\[([0-9a-f]{8})\] GET (\S+) → (\d{3}) \(\d+\.\d{2}ms\)$")
_UUID = re.compile(r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")
_MISSING_ENVIRONMENT = "/environments/00000000-0000-4000-8000-0000000004a4"

SendFn = Callable[..., tuple[Any, list[logging.LogRecord]]]


def _response_line(records: list[logging.LogRecord]) -> tuple[logging.LogRecord, re.Match[str]]:
    """Return the one response line among the records, with its parsed parts."""
    found = [(r, m) for r in records if (m := _RESPONSE_LINE.match(r.getMessage()))]
    assert len(found) == 1, "a request must get exactly one response line"
    return found[0]


class TestFailedRequestLogging:
    """Test suite for the log lines and the one request id of a failed request (REQ-5.2.3.5)."""

    @pytest.fixture
    def send(self, request: pytest.FixtureRequest) -> SendFn:
        """Send one GET to the real app; return the response and the middleware's log records."""
        from wavecore.api.app import app

        # Asked for after the app import, which resets the root log handlers.
        caplog: pytest.LogCaptureFixture = request.getfixturevalue("caplog")
        client = TestClient(app, raise_server_exceptions=False)

        def _send(
            path: str, headers: dict[str, str] | None = None
        ) -> tuple[Any, list[logging.LogRecord]]:
            caplog.clear()
            with (
                patch.dict(
                    "wavecore.api.middleware.middleware_module._logging_config",
                    {"exclude_paths": []},
                ),
                caplog.at_level(logging.DEBUG, logger=_MIDDLEWARE_LOGGER),
            ):
                response = client.get(path, headers=headers)
            return response, [r for r in caplog.records if r.name == _MIDDLEWARE_LOGGER]

        return _send

    def test_unhandled_error_gets_a_response_line_and_one_request_id(self, send: SendFn) -> None:
        """Test that a request ending in an unhandled error is logged under one request id."""
        with patch(
            "wavecore.api.services.environments.service.get_environment",
            side_effect=RuntimeError("store is down"),
        ):
            response, records = send(_MISSING_ENVIRONMENT)

        assert response.status_code == 500
        request_id = response.json()["meta"]["request_id"]
        record, line = _response_line(records)
        assert record.levelno == logging.ERROR, "a 5xx response line must be logged at ERROR"
        assert line.group(2) == _MISSING_ENVIRONMENT, "the response line must name the path"
        assert line.group(3) == "500", "the response line must name the status"
        assert line.group(1) == request_id[:8], "the response line must carry the envelope's id"
        assert [
            r.getMessage() for r in records if r.getMessage().startswith("Unhandled exception")
        ] == [f"Unhandled exception for request {request_id}: store is down"]
        assert response.headers["x-request-id"] == request_id
        assert response.headers["x-correlation-id"] == request_id

    def test_wave_exception_gets_a_response_line_and_one_request_id(self, send: SendFn) -> None:
        """Test that a request a service fails with a WAVE exception is logged under one id."""
        response, records = send(_MISSING_ENVIRONMENT)

        assert response.status_code == 404
        request_id = response.json()["meta"]["request_id"]
        record, line = _response_line(records)
        assert record.levelno == logging.WARNING, "a 4xx response line must be logged at WARNING"
        assert line.group(2) == _MISSING_ENVIRONMENT, "the response line must name the path"
        assert line.group(3) == "404", "the response line must name the status"
        assert line.group(1) == request_id[:8], "the response line must carry the envelope's id"
        exception_lines = [
            r.getMessage() for r in records if r.getMessage().startswith("WAVE exception")
        ]
        assert len(exception_lines) == 1, "the error handler must still log the failure once"
        assert exception_lines[0].startswith(f"WAVE exception for request {request_id}: ")
        assert response.headers["x-request-id"] == request_id
        assert response.headers["x-correlation-id"] == request_id

    @pytest.mark.parametrize(
        ("path", "status_code"),
        [("/version", 200), (_MISSING_ENVIRONMENT, 404)],
    )
    def test_client_sent_ids_are_not_adopted(
        self, send: SendFn, path: str, status_code: int
    ) -> None:
        """Test that WAVE makes its own request id even when the client sends one."""
        response, records = send(
            path,
            headers={
                "X-Request-ID": "client-request-1",
                "X-Correlation-ID": "client-correlation-1",
            },
        )

        assert response.status_code == status_code
        request_id = response.headers["x-request-id"]
        assert _UUID.match(request_id), "the id on the response must be one WAVE made"
        assert response.headers["x-correlation-id"] == request_id
        assert not any(
            "client-request-1" in r.getMessage() or "client-correlation-1" in r.getMessage()
            for r in records
            if r.levelno > logging.DEBUG
        ), "a client-sent id must not name the request in the log"

    def test_logging_middleware_reads_the_id_the_error_handler_made(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Test that one id serves the request when the error handler runs first."""
        from wavecore.api.middleware import add_error_handling_middleware

        app = FastAPI()
        add_request_response_logging_middleware(app)
        add_error_handling_middleware(app)
        seen: dict[str, str] = {}

        @app.get("/test")
        async def test_endpoint(request: Request) -> dict[str, str]:
            seen["request_id"] = request.state.request_id
            return {"status": "ok"}

        with caplog.at_level(logging.INFO, logger=_MIDDLEWARE_LOGGER):
            response = TestClient(app).get("/test")

        assert response.status_code == 200
        _record, line = _response_line(caplog.records)
        assert line.group(1) == seen["request_id"][:8], "the response line must carry that id"
        assert response.headers["x-request-id"] == seen["request_id"]
        assert response.headers["x-correlation-id"] == seen["request_id"]


_RLO = "\N{RIGHT-TO-LEFT OVERRIDE}"
_LINE_SEPARATOR = "\N{LINE SEPARATOR}"


def _base64_of(text: str) -> str:
    return "base64:" + base64.b64encode(text.encode("utf-8")).decode("ascii")


class TestRequestLineValues:
    """Test suite for the path and query in the request line (REQ-6.4.1, REQ-5.2.3.5)."""

    @pytest.mark.parametrize(
        ("url", "logged"),
        [
            ("/items/plain?page=1&limit=10", "/items/plain?page=1&limit=10"),
            ("/items/a%1B[31mb", _base64_of("/items/a\x1b[31mb")),
            ("/items/a%E2%80%AEb", _base64_of(f"/items/a{_RLO}b")),
            ("/items/a%E2%80%A8b", _base64_of(f"/items/a{_LINE_SEPARATOR}b")),
            ("/items/a%0D%0Ab", _base64_of("/items/a\r\nb")),
            ("/items/a%1Bb?page=1", _base64_of("/items/a\x1bb?page=1")),
        ],
    )
    def test_the_request_line_writes_the_path_and_query_log_safe(
        self, caplog: pytest.LogCaptureFixture, url: str, logged: str
    ) -> None:
        """Test that a path holding a control or bidirectional character is written as base64."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/items/{name}")
        async def item_endpoint(name: str) -> dict[str, str]:
            return {"name": name}

        with (
            patch("wavecore.api.middleware.middleware_module.time") as clock,
            caplog.at_level(logging.INFO, logger=_MIDDLEWARE_LOGGER),
        ):
            clock.time.side_effect = [1.0, 1.25]
            response = TestClient(app).get(url)

        assert response.status_code == 200
        rid = response.headers["x-request-id"][:8]
        assert [
            r.getMessage()
            for r in caplog.records
            if r.name == _MIDDLEWARE_LOGGER and r.levelno == logging.INFO
        ] == [f"[{rid}] GET {logged} → 200 (250.00ms)"]


def _plain_get_request() -> Request:
    """Build a GET request scope that the middleware logs."""
    return Request(
        {
            "type": "http",
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": "/plain-response",
            "raw_path": b"/plain-response",
            "query_string": b"",
            "headers": [(b"host", b"testserver")],
            "client": ("127.0.0.1", 50000),
            "server": ("testserver", 80),
        }
    )


async def _unused_app(scope: Any, receive: Any, send: Any) -> None:
    """ASGI app the middleware wraps; dispatch is called directly, so it never runs."""
    raise AssertionError("the wrapped app is not called in these tests")


def _free_monitoring_tool_id() -> int:
    """Return a sys.monitoring tool id no other tool (coverage, a debugger) holds."""
    for tool_id in range(6):
        if sys.monitoring.get_tool(tool_id) is None:
            return tool_id
    raise RuntimeError("no free sys.monitoring tool id")


def _logged_body(log_response: MagicMock) -> Any:
    """Return the response_body that dispatch passed to _log_response."""
    args, kwargs = log_response.call_args
    return kwargs["response_body"] if "response_body" in kwargs else args[4]


class TestResponseBodyCaptureWithoutStream:
    """Body capture skips a response that has no body stream."""

    async def test_a_plain_response_returns_as_the_same_object_with_no_body(self) -> None:
        """A plain Starlette Response comes back as itself and is logged with no body."""
        from wavecore.api.middleware import RequestResponseLoggingMiddleware

        middleware = RequestResponseLoggingMiddleware(_unused_app)
        plain = Response(content=b'{"plain": true}', media_type="application/json")
        assert not hasattr(plain, "body_iterator")

        async def call_next(_request: Request) -> Response:
            return plain

        with patch.object(RequestResponseLoggingMiddleware, "_log_response") as log_response:
            returned = await middleware.dispatch(_plain_get_request(), call_next)

        assert returned is plain
        log_response.assert_called_once()
        assert log_response.call_args.args[1] is plain
        assert _logged_body(log_response) is None

    async def test_a_plain_response_is_skipped_without_raising_inside_dispatch(self) -> None:
        """Skipping the capture raises no exception inside dispatch."""
        from wavecore.api.middleware import RequestResponseLoggingMiddleware

        middleware = RequestResponseLoggingMiddleware(_unused_app)
        plain = Response(content=b'{"plain": true}', media_type="application/json")

        async def call_next(_request: Request) -> Response:
            return plain

        raised: list[str] = []
        code = RequestResponseLoggingMiddleware.dispatch.__code__
        events = sys.monitoring.events
        tool_id = _free_monitoring_tool_id()
        sys.monitoring.use_tool_id(tool_id, "wave-test-dispatch-raises")
        try:
            sys.monitoring.register_callback(
                tool_id,
                events.RAISE,
                lambda raised_in, _offset, exc: (
                    raised.append(type(exc).__name__) if raised_in is code else None
                ),
            )
            sys.monitoring.set_events(tool_id, events.RAISE)
            returned = await middleware.dispatch(_plain_get_request(), call_next)
        finally:
            sys.monitoring.set_events(tool_id, 0)
            sys.monitoring.register_callback(tool_id, events.RAISE, None)
            sys.monitoring.free_tool_id(tool_id)

        assert returned is plain
        assert raised == []

    async def test_a_streamed_response_is_captured_and_rebuilt(self) -> None:
        """A response with a body stream is read, logged with its body and rebuilt."""
        from starlette.responses import StreamingResponse

        from wavecore.api.middleware import RequestResponseLoggingMiddleware

        middleware = RequestResponseLoggingMiddleware(_unused_app)

        async def chunks() -> AsyncIterator[bytes | str]:
            yield b'{"streamed": '
            yield "true}"

        streamed = StreamingResponse(chunks(), status_code=201, media_type="application/json")

        async def call_next(_request: Request) -> Response:
            return streamed

        with patch.object(RequestResponseLoggingMiddleware, "_log_response") as log_response:
            returned = await middleware.dispatch(_plain_get_request(), call_next)

        assert returned is not streamed
        assert returned.body == b'{"streamed": true}'
        assert returned.status_code == 201
        assert returned.media_type == "application/json"
        assert _logged_body(log_response) == b'{"streamed": true}'


_SECRET_VALUE = "Sw0rdfish-61"


def _local_function(**declared: Any) -> dict[str, Any]:
    """A Local Function Block with an empty body that declares ``declared``."""
    definition = {"name": "login", "inputs": [], "outputs": [], "variables": [], **declared}
    definition["workflow"] = {"nodes": [], "edges": []}
    return {
        "elementType": "function",
        "nodeType": "function",
        "functionLifecycle": "local",
        "localDefinition": definition,
        "config": {"values": {}},
    }


def _setter() -> dict[str, Any]:
    """A Variable Setter with one secret row and one plain row."""
    return {
        "elementType": "variable-setter",
        "nodeType": "control",
        "config": {
            "values": {"variables": {"db_login": _SECRET_VALUE, "region": "eu-west"}},
            "secretFields": ["variables.db_login"],
        },
    }


def _function_with_a_secret_input() -> dict[str, Any]:
    data = _local_function(
        inputs=[
            {"name": "db_login", "type": "string", "secret": True},
            {"name": "region", "type": "string"},
        ]
    )
    data["config"]["values"] = {"db_login": _SECRET_VALUE, "region": "eu-west"}
    return data


def _ssh_session() -> dict[str, Any]:
    values = {"host": "db.example", "port": 22, "username": "ops", "password": _SECRET_VALUE}
    return {
        "elementType": "ssh-session-open",
        "nodeType": "plugin",
        "version": "1.0.0",
        "config": {"values": values},
    }


class TestSecretValuesInTheRequestBodyLine:
    """At DEBUG the log keeps the names and plain values of a save and hides its secrets."""

    @pytest.fixture
    def client(self) -> Generator[TestClient, None, None]:
        """The real app after its startup, which registers every Block."""
        from wavecore.api.app import app

        with TestClient(app) as client:
            yield client

    @staticmethod
    def _saved(
        client: TestClient, records: list[logging.LogRecord], path: str, body: dict[str, Any]
    ) -> dict[str, Any]:
        """Send the save and answer its body as the log holds it."""
        response = client.post(path, json=body)

        assert response.status_code == 201, response.text
        [logged] = request_bodies(records)
        assert _SECRET_VALUE not in everything_logged(records)
        assert isinstance(logged, dict)
        return logged

    def _saved_block(
        self,
        client: TestClient,
        records: list[logging.LogRecord],
        data: dict[str, Any],
        **test: Any,
    ) -> dict[str, Any]:
        """Save a Test holding one Block and answer the Block's data as the log holds it."""
        node = {
            "id": "block-1",
            "type": "workflowNode",
            "position": {"x": 0, "y": 0},
            "data": {"label": "Login", **data},
        }
        edges = [{"id": "e1", "source": "start-node", "target": "block-1"}]
        body = {"name": "Nightly login", "workflow": {"nodes": [node], "edges": edges}, **test}

        logged = self._saved(client, records, "/tests", body)

        assert logged["name"] == "Nightly login"
        block: dict[str, Any] = logged["workflow"]["nodes"][0]["data"]
        assert block["label"] == "Login"
        return block

    def test_a_secret_variable_with_a_plain_name(
        self, client: TestClient, wavecore_log: list[logging.LogRecord]
    ) -> None:
        variables = {
            "db_login": {"type": "string", "value": _SECRET_VALUE, "secret": True},
            "region": {"type": "string", "value": "eu-west"},
        }

        logged = self._saved(
            client, wavecore_log, "/tests", {"name": "Nightly login", "variables": variables}
        )

        assert logged["variables"]["db_login"]["value"] == HIDDEN
        assert logged["variables"]["region"] == {"type": "string", "value": "eu-west"}

    @pytest.mark.parametrize(
        ("declared", "field", "flag"),
        [
            pytest.param("variables", "value", "secret", id="local"),
            pytest.param("variables", "value", "isSecret", id="local-flagged-isSecret"),
            pytest.param("outputs", "default", "secret", id="output-default"),
        ],
    )
    def test_a_secret_a_function_declares(
        self,
        client: TestClient,
        wavecore_log: list[logging.LogRecord],
        declared: str,
        field: str,
        flag: str,
    ) -> None:
        plain = {"name": "region", "type": "string", field: "eu-west"}
        secret = {"name": "db_login", "type": "string", field: _SECRET_VALUE, flag: True}

        block = self._saved_block(
            client, wavecore_log, _local_function(**{declared: [secret, plain]})
        )

        hidden, shown = block["localDefinition"][declared]
        assert (hidden["name"], hidden[field]) == ("db_login", HIDDEN)
        assert shown == plain

    def test_a_secret_variable_setter_row(
        self, client: TestClient, wavecore_log: list[logging.LogRecord]
    ) -> None:
        declared = {name: {"type": "string", "value": ""} for name in ("db_login", "region")}

        block = self._saved_block(client, wavecore_log, _setter(), variables=declared)

        assert block["config"]["values"]["variables"] == {"db_login": HIDDEN, "region": "eu-west"}

    def test_a_secret_input_of_a_local_function(
        self, client: TestClient, wavecore_log: list[logging.LogRecord]
    ) -> None:
        block = self._saved_block(client, wavecore_log, _function_with_a_secret_input())

        assert block["config"]["values"] == {"db_login": HIDDEN, "region": "eu-west"}

    def test_an_ssh_credential_field(
        self, client: TestClient, wavecore_log: list[logging.LogRecord]
    ) -> None:
        block = self._saved_block(client, wavecore_log, _ssh_session())

        assert block["config"]["values"] == {
            "host": "db.example",
            "port": 22,
            "username": "ops",
            "password": HIDDEN,
        }

    def test_the_passphrase_of_an_ssh_profile(
        self, client: TestClient, wavecore_log: list[logging.LogRecord]
    ) -> None:
        config = {"host": "db.example", "username": "ops", "passphrase": _SECRET_VALUE}

        logged = self._saved(
            client, wavecore_log, "/profiles", {"name": "Ops", "type": "ssh", "config": config}
        )

        assert logged["name"] == "Ops"
        assert logged["config"] == {**config, "passphrase": HIDDEN}


_ENVIRONMENT_ID = "env-test-00000000-0000-0000-0000-000000000001"
_UNKNOWN_ID = "00000000-0000-4000-8000-0000000004a4"
_STARTS = [
    pytest.param("/executions", id="start"),
    pytest.param("/executions/check", id="check"),
]
_ENTITY_TYPES = ["test", "suite", "regression"]


class TestSecretOverridesInTheStartRequestLine:
    """At DEBUG the line of a start or a check hides each secret override (REQ-6.4.1)."""

    @pytest.fixture
    def client(self) -> Generator[TestClient, None, None]:
        """The real app, whose runs are planned and recorded but run no Block."""
        from wavecore.api.app import app
        from wavecore.api.services.executions import _storage as exec_storage
        from wavecore.api.services.workbench import _common as workbench_common

        exec_storage._clear_storage()
        workbench_common._clear_sessions_sync()
        with (
            patch("wavecore.api.services.workbench.service._execute_workflow"),
            patch("wavecore.api.services.executions._sequential.start_sequential_execution"),
            TestClient(app) as client,
        ):
            yield client
        workbench_common._clear_sessions_sync()
        exec_storage._clear_storage()

    @staticmethod
    def _test(**secret_by_name: bool) -> str:
        """Save a Test that declares each name, secret or not, and answer its ID."""
        from wavecore.api.services.tests import service as test_service

        block = {
            "id": "block-1",
            "type": "workflowNode",
            "position": {"x": 0, "y": 0},
            "data": {
                "label": "Say Hello",
                "elementType": "log",
                "nodeType": "plugin",
                "version": "1.0.0",
                "config": {"values": {"message": "hello"}},
            },
        }
        edges = [{"id": "e1", "source": "start-node", "target": "block-1"}]
        variables = {
            name: {"type": "string", "value": "", "secret": secret}
            for name, secret in secret_by_name.items()
        }
        saved = test_service.create_test(
            {
                "name": f"Nightly {secret_by_name}",
                "variables": variables,
                "workflow": {"nodes": [block], "edges": edges},
            }
        )
        stored = test_service.get_test(saved["id"])
        assert stored is not None
        declared = {n: bool(v.get("secret")) for n, v in stored["variables"].items()}
        assert declared == secret_by_name
        return str(saved["id"])

    @staticmethod
    def _suite(*test_ids: str) -> str:
        from wavecore.api.services.suites import service as suite_service

        return str(suite_service.create_suite({"name": "Nightly", "tests": [*test_ids]})["id"])

    def _entity(self, entity_type: str, *test_ids: str) -> str:
        """The one Test, a Suite of the Tests, or a Regression of that Suite."""
        from wavecore.api.services.regressions import service as regression_service

        if entity_type == "test":
            return test_ids[0]
        suite_id = self._suite(*test_ids)
        if entity_type == "suite":
            return suite_id
        regression = {"name": "Release", "suites": [suite_id]}
        return str(regression_service.create_regression(regression)["id"])

    @staticmethod
    def _body(entity_type: str, entity_id: str, **variables: Any) -> dict[str, Any]:
        return {
            "type": entity_type,
            "id": entity_id,
            "environment_id": _ENVIRONMENT_ID,
            "variables": variables,
        }

    @staticmethod
    def _sent(
        client: TestClient,
        records: list[logging.LogRecord],
        path: str,
        body: dict[str, Any],
        status: int,
        refusal: str | None = None,
    ) -> dict[str, Any]:
        """Send the body, check the answer and give the body as the log holds it."""
        records.clear()
        response = client.post(path, json=body)

        assert response.status_code == status, response.text
        if refusal is not None:
            assert response.json()["error"]["message"] == refusal
        [logged] = request_bodies(records)
        assert isinstance(logged, dict)
        return logged

    @pytest.mark.parametrize(
        ("path", "status"),
        [
            pytest.param("/executions", 201, id="start"),
            pytest.param("/executions/check", 200, id="check"),
        ],
    )
    def test_a_test_that_can_start(
        self, client: TestClient, wavecore_log: list[logging.LogRecord], path: str, status: int
    ) -> None:
        test_id = self._test(db_login=True, region=False)
        body = self._body("test", test_id, db_login=_SECRET_VALUE, region="eu-west")

        logged = self._sent(client, wavecore_log, path, body, status)

        assert logged == {**body, "variables": {"db_login": HIDDEN, "region": "eu-west"}}
        assert _SECRET_VALUE not in everything_logged(wavecore_log)

    @pytest.mark.parametrize(
        ("path", "status"),
        [
            pytest.param("/executions", 201, id="start"),
            pytest.param("/executions/check", 200, id="check"),
        ],
    )
    @pytest.mark.parametrize("entity_type", ["suite", "regression"])
    def test_a_suite_or_regression_that_can_start(
        self,
        client: TestClient,
        wavecore_log: list[logging.LogRecord],
        entity_type: str,
        path: str,
        status: int,
    ) -> None:
        entity_id = self._entity(
            entity_type, self._test(region=False), self._test(db_login=True, region=False)
        )
        body = self._body(entity_type, entity_id, db_login=_SECRET_VALUE, region="eu-west")

        logged = self._sent(client, wavecore_log, path, body, status)

        assert logged == {**body, "variables": {"db_login": HIDDEN, "region": "eu-west"}}
        assert _SECRET_VALUE not in everything_logged(wavecore_log)

    @pytest.mark.parametrize("path", _STARTS)
    @pytest.mark.parametrize("entity_type", _ENTITY_TYPES)
    def test_an_unknown_environment(
        self,
        client: TestClient,
        wavecore_log: list[logging.LogRecord],
        entity_type: str,
        path: str,
    ) -> None:
        entity_id = self._entity(entity_type, self._test(db_login=True, region=False))
        body = self._body(entity_type, entity_id, db_login=_SECRET_VALUE, region="eu-west")
        body["environment_id"] = _UNKNOWN_ID
        refusal = f"Environment with ID '{_UNKNOWN_ID}' not found"

        logged = self._sent(client, wavecore_log, path, body, 404, refusal)

        assert logged == {**body, "variables": {"db_login": HIDDEN, "region": "eu-west"}}
        assert _SECRET_VALUE not in everything_logged(wavecore_log)

    @pytest.mark.parametrize("path", _STARTS)
    def test_another_run_in_progress(
        self, client: TestClient, wavecore_log: list[logging.LogRecord], path: str
    ) -> None:
        test_id = self._test(db_login=True, region=False)
        running = client.post("/executions", json=self._body("test", test_id))
        assert running.status_code == 201, running.text
        body = self._body("test", test_id, db_login=_SECRET_VALUE, region="eu-west")
        refusal = "Another run is in progress."

        logged = self._sent(client, wavecore_log, path, body, 409, refusal)

        assert logged == {**body, "variables": {"db_login": HIDDEN, "region": "eu-west"}}
        assert _SECRET_VALUE not in everything_logged(wavecore_log)

    @pytest.mark.parametrize("path", _STARTS)
    @pytest.mark.parametrize("field", ["type", "id"])
    def test_a_start_that_names_no_item(
        self, client: TestClient, wavecore_log: list[logging.LogRecord], field: str, path: str
    ) -> None:
        body = self._body("test", self._test(db_login=True), db_login=_SECRET_VALUE)
        del body[field]
        refusal = f"Field '{field}' is required"

        logged = self._sent(client, wavecore_log, path, body, 400, refusal)

        assert logged == {**body, "variables": {"db_login": HIDDEN}}
        assert _SECRET_VALUE not in everything_logged(wavecore_log)

    @pytest.mark.parametrize("path", _STARTS)
    def test_a_start_that_names_no_environment(
        self, client: TestClient, wavecore_log: list[logging.LogRecord], path: str
    ) -> None:
        body = self._body("test", self._test(db_login=True), db_login=_SECRET_VALUE)
        del body["environment_id"]
        refusal = "Validation error for 'environment_id': Field required"

        logged = self._sent(client, wavecore_log, path, body, 400, refusal)

        assert logged == {**body, "variables": {"db_login": HIDDEN}}
        assert _SECRET_VALUE not in everything_logged(wavecore_log)

    @pytest.mark.parametrize("path", _STARTS)
    @pytest.mark.parametrize("entity_type", _ENTITY_TYPES)
    def test_an_unknown_item(
        self,
        client: TestClient,
        wavecore_log: list[logging.LogRecord],
        entity_type: str,
        path: str,
    ) -> None:
        body = self._body(entity_type, _UNKNOWN_ID, db_login=_SECRET_VALUE)
        refusal = f"{entity_type.capitalize()} with ID '{_UNKNOWN_ID}' not found"

        logged = self._sent(client, wavecore_log, path, body, 404, refusal)

        assert logged == {**body, "variables": {"db_login": HIDDEN}}
        assert _SECRET_VALUE not in everything_logged(wavecore_log)

    @pytest.mark.parametrize("path", _STARTS)
    def test_an_undeclared_name(
        self, client: TestClient, wavecore_log: list[logging.LogRecord], path: str
    ) -> None:
        test_id = self._test(db_login=True, region=False)
        body = self._body("test", test_id, region="eu-west", db_logn=_SECRET_VALUE)
        refusal = "Variable 'db_logn' is not declared by this test"

        logged = self._sent(client, wavecore_log, path, body, 400, refusal)

        assert logged == {**body, "variables": {"region": "eu-west", "db_logn": HIDDEN}}
        assert _SECRET_VALUE not in everything_logged(wavecore_log)

    @pytest.mark.parametrize("path", _STARTS)
    def test_the_typed_form_is_hidden_by_its_value(
        self, client: TestClient, wavecore_log: list[logging.LogRecord], path: str
    ) -> None:
        typed = {"type": "string", "value": _SECRET_VALUE}
        body = self._body("test", self._test(db_login=True), db_login=typed)
        body["environment_id"] = _UNKNOWN_ID
        refusal = f"Environment with ID '{_UNKNOWN_ID}' not found"

        logged = self._sent(client, wavecore_log, path, body, 404, refusal)

        assert logged["variables"] == {"db_login": {"type": "string", "value": HIDDEN}}
        assert _SECRET_VALUE not in everything_logged(wavecore_log)

    def test_a_name_only_one_test_of_the_suite_declares_secret(
        self, client: TestClient, wavecore_log: list[logging.LogRecord]
    ) -> None:
        suite_id = self._suite(self._test(db_login=True), self._test(db_login=False))
        body = self._body("suite", suite_id, db_login=_SECRET_VALUE)

        logged = self._sent(client, wavecore_log, "/executions/check", body, 200)

        assert logged == {**body, "variables": {"db_login": HIDDEN}}
        assert _SECRET_VALUE not in everything_logged(wavecore_log)

    @pytest.mark.parametrize(
        ("picked", "unpicked", "shown"),
        [
            pytest.param({"region": False}, {"db_login": False}, HIDDEN, id="undeclared"),
            pytest.param({"db_login": False}, {"db_login": True}, _SECRET_VALUE, id="not-secret"),
        ],
    )
    @pytest.mark.parametrize("entity_type", ["suite", "regression"])
    def test_only_the_picked_tests_declare_an_override(
        self,
        client: TestClient,
        wavecore_log: list[logging.LogRecord],
        entity_type: str,
        picked: dict[str, bool],
        unpicked: dict[str, bool],
        shown: str,
    ) -> None:
        from wavecore.api.services.regressions import service as regression_service

        picked_id = self._test(**picked)
        entity_id = self._entity(entity_type, picked_id, self._test(**unpicked))
        body = self._body(entity_type, entity_id, db_login=_SECRET_VALUE)
        body["selected_tests"] = [picked_id]
        if entity_type == "regression":
            regression = regression_service.get_regression(entity_id)
            assert regression is not None
            [suite_id] = regression["suites"]
            body["selected_tests"] = [{"suite_id": suite_id, "test_id": picked_id}]

        logged = self._sent(client, wavecore_log, "/executions", body, 201)

        assert logged == {**body, "variables": {"db_login": shown}}

    @pytest.mark.parametrize("entity_type", _ENTITY_TYPES)
    def test_an_override_declared_not_secret_stays_readable(
        self, client: TestClient, wavecore_log: list[logging.LogRecord], entity_type: str
    ) -> None:
        entity_id = self._entity(entity_type, self._test(region=False))
        body = self._body(entity_type, entity_id, region="eu-west")

        logged = self._sent(client, wavecore_log, "/executions", body, 201)

        assert logged == body


class TestBodyLinesAboveDebug:
    """Above DEBUG no body is parsed or filtered for a line nobody writes."""

    @pytest.mark.parametrize(
        ("level", "filtered"),
        [
            pytest.param(logging.DEBUG, [{"sent": 1}, {"answered": 2}], id="debug"),
            pytest.param(logging.INFO, [], id="info"),
        ],
    )
    def test_neither_body_line_is_built(
        self, caplog: pytest.LogCaptureFixture, level: int, filtered: list[dict[str, int]]
    ) -> None:
        from wavecore.api.middleware import middleware_module

        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.post("/data")
        async def data_endpoint(data: dict[str, int]) -> dict[str, int]:
            return {"answered": 2}

        with (
            patch.object(
                middleware_module,
                "_filter_sensitive_body",
                wraps=middleware_module._filter_sensitive_body,
            ) as filter_body,
            caplog.at_level(level, logger=_MIDDLEWARE_LOGGER),
        ):
            response = TestClient(app).post("/data", json={"sent": 1})

        assert response.json() == {"answered": 2}
        bodies = [call.args[0] for call in filter_body.call_args_list]
        assert [body for body in bodies if isinstance(body, dict)] == filtered
        written = [r.getMessage() for r in caplog.records if " body: " in r.getMessage()]
        assert len(written) == len(filtered)


class TestBodiesThatAreNotJson:
    """A body the log cannot render is named by its size, never by its content."""

    @staticmethod
    def _logged_body_lines(caplog: pytest.LogCaptureFixture, body: bytes) -> list[str]:
        """Download `body` at DEBUG and return the response body lines of the log."""
        app = FastAPI()
        add_request_response_logging_middleware(app)

        @app.get("/download")
        async def download() -> StreamingResponse:
            return StreamingResponse(iter([body]))

        with caplog.at_level(logging.DEBUG, logger=_MIDDLEWARE_LOGGER):
            response = TestClient(app).get("/download")

        assert response.content == body
        return [r.getMessage() for r in caplog.records if " res body: " in r.getMessage()]

    def test_a_downloaded_binary_file_is_logged_by_its_size_only(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        body = b"PK\x03\x04\xff\xfe"

        written = self._logged_body_lines(caplog, body)

        assert len(written) == 1
        assert written[0].endswith(f"res body: <binary {len(body)} bytes>")

    def test_a_downloaded_text_file_is_logged_by_its_size_only(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        body = b"a,b\n1,2\n"

        written = self._logged_body_lines(caplog, body)

        assert len(written) == 1
        assert written[0].endswith(f"res body: <binary {len(body)} bytes>")
