"""Typed profile values, number refusals and alias rules through the API."""

import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.save_body_support import started_app


@pytest.fixture
def client() -> Iterator[TestClient]:
    with started_app() as started:
        yield started


def environment(client: TestClient) -> str:
    response = client.post("/environments", json={"name": f"PB-env-{uuid.uuid4().hex[:6]}"})
    assert response.status_code == 201, response.text
    return str(response.json()["data"]["id"])


def custom_profile(client: TestClient, name: str, env_id: str) -> str:
    response = client.post(
        "/profiles",
        json={
            "name": name,
            "type": "custom",
            "tags": [],
            "environment_values": {
                env_id: {"host": {"type": "string", "secret": False, "value": "h"}}
            },
        },
    )
    assert response.status_code == 201, response.text
    return str(response.json()["data"]["id"])


def bound_log(profile_id: str, profile_name: str, alias: str) -> dict[str, Any]:
    return {
        "id": "log-node-1",
        "type": "workflowNode",
        "position": {"x": 100, "y": 100},
        "data": {
            "elementType": "log",
            "nodeType": "plugin",
            "version": "1.0.0",
            "label": "Log",
            "config": {
                "values": {"message": "hi"},
                "profileBindings": [
                    {
                        "profileId": profile_id,
                        "profileName": profile_name,
                        "profileType": "custom",
                        "alias": alias,
                        "fields": [{"name": "host", "type": "string"}],
                    }
                ],
            },
        },
    }


class TestTypedProfileValues:
    """A database profile takes a numeric port and its digit text, and refuses other text."""

    def _create(self, client: TestClient, env_id: str, port: Any) -> Any:
        return client.post(
            "/profiles",
            json={
                "name": f"PB-db-{uuid.uuid4().hex[:6]}",
                "type": "database",
                "environment_values": {env_id: {"host": "db.example.com", "port": port}},
            },
        )

    def test_a_numeric_port_is_kept_as_a_number(self, client: TestClient) -> None:
        env_id = environment(client)

        response = self._create(client, env_id, 5432)

        assert response.status_code == 201, response.text
        port = response.json()["data"]["environment_values"][env_id]["port"]
        assert port == 5432
        assert isinstance(port, int)

    def test_digit_text_is_kept_as_written(self, client: TestClient) -> None:
        env_id = environment(client)

        response = self._create(client, env_id, "5433")

        assert response.status_code == 201, response.text
        assert str(response.json()["data"]["environment_values"][env_id]["port"]) == "5433"

    def test_text_that_is_no_number_is_refused_naming_the_integer(self, client: TestClient) -> None:
        env_id = environment(client)

        response = self._create(client, env_id, "db-port")

        assert response.status_code == 400, response.text
        assert "integer" in response.text.lower()


class TestProfileNumberRefusals:
    """The API refuses a Port out of range or no integer, and a custom integer of 20 digits."""

    @pytest.mark.parametrize(
        ("values", "message"),
        [
            pytest.param(
                {"port": 70000},
                "Configuration validation failed at 'config.port': must be between 1 and 65535",
                id="Port 70000",
            ),
            pytest.param(
                {"port": 0},
                "Configuration validation failed at 'config.port': must be between 1 and 65535",
                id="Port 0",
            ),
            pytest.param(
                {"port": "1.9"},
                "Configuration validation failed at 'config.port': expected integer, got string",
                id="Port 1.9",
            ),
        ],
    )
    def test_a_database_port_is_refused(
        self, client: TestClient, values: dict[str, Any], message: str
    ) -> None:
        env_id = environment(client)
        name = f"zz-prof-refused-{uuid.uuid4().hex[:6]}"
        row = {"host": "db", "database": "wave", "username": "wave", "password": "pw", **values}

        response = client.post(
            "/profiles",
            json={
                "name": name,
                "type": "database",
                "description": "",
                "tags": [],
                "environment_values": {env_id: row},
            },
        )

        assert response.status_code == 400, response.text
        assert response.json()["error"]["message"] == message
        listed = client.get(f"/profiles?search={name}").json()["data"]
        assert [p for p in listed if p["name"] == name] == []

    def test_a_custom_integer_of_20_digits_is_refused(self, client: TestClient) -> None:
        env_id = environment(client)
        name = f"zz-prof-refused-{uuid.uuid4().hex[:6]}"
        big = {"type": "integer", "secret": False, "value": "12345678901234567890"}

        response = client.post(
            "/profiles",
            json={
                "name": name,
                "type": "custom",
                "tags": [],
                "environment_values": {env_id: {"big": big}},
            },
        )

        assert response.status_code == 400, response.text
        assert response.json()["error"]["message"] == (
            "Configuration validation failed at 'config.big': expected at most 19 digits, got 20"
        )
        listed = client.get(f"/profiles?search={name}").json()["data"]
        assert [p for p in listed if p["name"] == name] == []


class TestProfileAliases:
    def test_a_binding_keeps_the_alias_and_the_profile_name(self, client: TestClient) -> None:
        env_id = environment(client)
        profile_id = custom_profile(client, "PB-prof-9", env_id)
        created = client.post(
            "/tests",
            json={
                "name": f"PB-test-9-{uuid.uuid4().hex[:6]}",
                "workflow": {
                    "nodes": [bound_log(profile_id, "PB-prof-9", "cpr_alias_x")],
                    "edges": [],
                },
                "variables": {},
            },
        )
        assert created.status_code == 201, created.text

        stored = client.get(f"/tests/{created.json()['data']['id']}").json()["data"]

        node = next(n for n in stored["workflow"]["nodes"] if n["id"] == "log-node-1")
        binding = node["data"]["config"]["profileBindings"][0]
        assert binding["alias"] == "cpr_alias_x"
        assert binding["profileName"] == "PB-prof-9"

    def test_a_variable_that_shadows_a_bound_alias_is_refused(self, client: TestClient) -> None:
        env_id = environment(client)
        profile_id = custom_profile(client, "PB-prof-1011", env_id)

        response = client.post(
            "/tests",
            json={
                "name": f"PB-test-1011-{uuid.uuid4().hex[:6]}",
                "tags": [],
                "variables": {"cpr": {"type": "string", "value": "preexisting"}},
                "workflow": {"nodes": [bound_log(profile_id, "PB-prof-1011", "cpr")], "edges": []},
            },
        )

        assert response.status_code == 422, response.text
        codes = [detail["code"] for detail in response.json()["error"]["details"]]
        assert "ALIAS_NAME_CONFLICT" in codes
