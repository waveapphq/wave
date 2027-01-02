"""What the admin routes answer while admin mode is not allowed (REQ-5.2.6.1, REQ-4.7.18).

Each one answers what an unknown route answers, whatever the request holds, so nothing tells that
the admin API exists. The log level and the secret masking are settings, not admin features: they
answer under /settings on every WAVE, and their old addresses are unknown routes.
"""

from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from httpx import Response

from tests.api.error_reply_support import assert_error_reply
from wavecore.api.app import app

UNKNOWN = "/admin/no-such-route"
BULK = ["executions", "tests", "suites", "regressions", "environments", "profiles"]
GATED = ["/admin/enable", "/admin/reset", *(f"/admin/bulk/{name}" for name in BULK)]
VALID_BODIES: dict[str, dict[str, Any]] = {
    "/admin/enable": {"reason": "Load the seed data"},
    "/admin/reset": {"confirm": True, "scope": ["entities"]},
}
WRONG_TYPES: dict[str, dict[str, Any]] = {
    "/admin/enable": {"reason": ["not", "text"]},
    "/admin/reset": {"confirm": "surely", "scope": 7},
}
JSON = {"content-type": "application/json"}
OLD_ADDRESSES = ["/admin/log-level", "/admin/secret-masking"]
SETTINGS = [
    pytest.param("/settings/log-level", {"level": "ERROR"}, id="log level"),
    pytest.param("/settings/secret-masking", {"test_variables": True}, id="secret masking"),
]
# These differ from one request to the next, whatever the route.
PER_REQUEST = {"x-request-id", "x-correlation-id", "date"}


def _valid(client: TestClient, path: str) -> Response:
    return client.post(path, json=VALID_BODIES.get(path, {"operations": []}))


def _wrong_types(client: TestClient, path: str) -> Response:
    return client.post(path, json=WRONG_TYPES.get(path, {"operations": "all"}))


def _broken_json(client: TestClient, path: str) -> Response:
    return client.post(path, content=b'{"reason": "x', headers=JSON)


def _no_body(client: TestClient, path: str) -> Response:
    return client.post(path)


BAD_BODIES: list[Any] = [
    pytest.param(_wrong_types, id="wrong types"),
    pytest.param(_broken_json, id="broken JSON"),
    pytest.param(_no_body, id="no body"),
]
Send = Callable[[TestClient, str], Response]


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


@pytest.fixture
def not_allowed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("WAVE_ADMIN_ALLOWED", "false")


@pytest.fixture
def allowed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("WAVE_ADMIN_ALLOWED", "true")


def shown(response: Response) -> tuple[int, bytes, dict[str, str]]:
    """Everything a caller can tell two answers apart by."""
    headers = {name: value for name, value in response.headers.items() if name not in PER_REQUEST}
    return response.status_code, response.content, headers


@pytest.mark.usefixtures("not_allowed")
class TestAdminModeNotAllowed:
    """The eight routes that take a body answer before they read it."""

    @pytest.mark.parametrize("path", GATED)
    def test_a_valid_body_answers_as_an_unknown_route_does(
        self, client: TestClient, path: str
    ) -> None:
        unknown = _valid(client, UNKNOWN)
        assert (unknown.status_code, unknown.json()) == (404, {"detail": "Not Found"})

        assert shown(_valid(client, path)) == shown(unknown)

    @pytest.mark.parametrize("send", BAD_BODIES)
    @pytest.mark.parametrize("path", GATED)
    def test_a_bad_body_is_not_read_before_the_answer(
        self, client: TestClient, path: str, send: Send
    ) -> None:
        unknown = send(client, UNKNOWN)
        assert (unknown.status_code, unknown.json()) == (404, {"detail": "Not Found"})

        response = send(client, path)

        assert shown(response) == shown(unknown)

    @pytest.mark.parametrize("path", GATED)
    def test_a_wrong_method_answers_as_before(self, client: TestClient, path: str) -> None:
        assert client.get(path).status_code == 405

    def test_the_api_listing_stays(self, client: TestClient) -> None:
        listed = client.get("/openapi.json").json()["paths"]

        assert set(GATED) <= set(listed)


@pytest.mark.usefixtures("allowed")
class TestAdminModeAllowed:
    """With admin mode allowed, a bad body is still named and an inactive mode still refused."""

    @pytest.mark.parametrize("send", BAD_BODIES)
    @pytest.mark.parametrize("path", GATED)
    def test_a_bad_body_answers_400(self, client: TestClient, path: str, send: Send) -> None:
        response = send(client, path)

        assert response.status_code == 400
        assert response.json()["error"]["code"] == "VALIDATION_ERROR"

    @pytest.mark.parametrize("path", GATED[1:])
    def test_a_valid_body_needs_active_admin_mode(
        self, client: TestClient, path: str, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from wavecore.api.routes.admin import routes

        monkeypatch.setattr(routes, "_admin_enabled", False)

        assert_error_reply(
            _valid(client, path), 403, "AUTHORIZATION_ERROR", "Admin mode must be enabled first"
        )


@pytest.mark.usefixtures("restore_log_levels")
class TestTheTwoSettingsRoutes:
    """They answer at their new address with and without admin mode, and not at the old one."""

    @pytest.mark.parametrize("allowed", ["false", "true"])
    @pytest.mark.parametrize(("path", "change"), SETTINGS)
    def test_the_new_address_reads_and_saves(
        self,
        client: TestClient,
        path: str,
        change: dict[str, Any],
        allowed: str,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        monkeypatch.setenv("WAVE_ADMIN_ALLOWED", allowed)

        saved = client.put(path, json=change)

        assert saved.status_code == 200
        read = client.get(path)
        assert read.status_code == 200
        [(name, value)] = change.items()
        assert (saved.json()[name], read.json()[name]) == (value, value)

    @pytest.mark.parametrize("allowed", ["false", "true"])
    @pytest.mark.parametrize("method", ["GET", "PUT"])
    @pytest.mark.parametrize("path", OLD_ADDRESSES)
    def test_the_old_address_is_an_unknown_route(
        self,
        client: TestClient,
        path: str,
        method: str,
        allowed: str,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        monkeypatch.setenv("WAVE_ADMIN_ALLOWED", allowed)
        unknown = client.request(method, UNKNOWN)

        response = client.request(method, path)

        assert response.json() == {"detail": "Not Found"}
        assert shown(response) == shown(unknown)
