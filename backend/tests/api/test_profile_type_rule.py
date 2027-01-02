"""The typed profile rule through the API: extra fields, type change, ports and secrets."""

import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.save_body_support import started_app
from wavecore.core.secrets.cipher import is_secret_envelope
from wavecore.core.secrets.masking import MASK_PLACEHOLDER

TYPE_CHANGE_REFUSED = "A profile's type can change only to custom"
PORT_REFUSED = "Configuration validation failed at 'config.port': must be between 1 and 65535"


@pytest.fixture
def client() -> Iterator[TestClient]:
    with started_app() as started:
        yield started


def environment(client: TestClient) -> str:
    response = client.post("/environments", json={"name": f"TR-env-{uuid.uuid4().hex[:6]}"})
    assert response.status_code == 201, response.text
    return str(response.json()["data"]["id"])


def unique(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:6]}"


def create(client: TestClient, profile_type: str, **body: Any) -> dict[str, Any]:
    response = client.post(
        "/profiles", json={"name": unique("TR-prof"), "type": profile_type, "tags": [], **body}
    )
    assert response.status_code == 201, response.text
    data: dict[str, Any] = response.json()["data"]
    return data


def read(client: TestClient, profile_id: str) -> dict[str, Any]:
    response = client.get(f"/profiles/{profile_id}")
    assert response.status_code == 200, response.text
    data: dict[str, Any] = response.json()["data"]
    return data


def stored(profile_id: str) -> dict[str, Any]:
    from wavecore.api.services.profiles import service as profile_service

    return next(doc for doc in profile_service.list_profile_documents() if doc["id"] == profile_id)


def inner(value: Any) -> Any:
    """A field's value, inside its typed wrapper or bare."""
    if isinstance(value, dict) and "value" in value:
        return value["value"]
    return value


def run_value(profile_id: str, env_id: str, field: str) -> Any:
    from wavecore.api.services.profiles import service as profile_service

    config = profile_service.get_profile_config_for_execution(profile_id, env_id)
    assert config is not None
    return config[field]


def run_secret_fields(profile_id: str, env_id: str) -> set[str]:
    from wavecore.api.services.profiles import service as profile_service

    return profile_service.get_profile_secret_field_names(profile_id, env_id)


def bind_in_a_test(client: TestClient, profile: dict[str, Any]) -> None:
    node = {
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
                        "profileId": profile["id"],
                        "profileName": profile["name"],
                        "profileType": profile["type"],
                        "alias": "bound",
                        "fields": [{"name": "host", "type": "string"}],
                    }
                ],
            },
        },
    }
    response = client.post(
        "/tests",
        json={
            "name": unique("TR-test"),
            "workflow": {"nodes": [node], "edges": []},
            "variables": {},
        },
    )
    assert response.status_code == 201, response.text


class TestTypedProfileExtraFields:
    """A typed profile holds its declared parameters plus any extra ones (REQ-5.2.4.8)."""

    def test_a_typed_profile_keeps_extra_fields_on_create(self, client: TestClient) -> None:
        env_id = environment(client)
        failover = {"type": "boolean", "secret": False, "value": True}

        created = create(
            client,
            "database",
            environment_values={
                env_id: {"host": "db.example.com", "failover": failover, "pool": "main"}
            },
        )

        again = read(client, created["id"])
        assert again["type"] == "database"
        assert again["environment_values"][env_id]["failover"] == failover
        assert again["environment_values"][env_id]["pool"] == "main"

    def test_a_typed_profile_keeps_extra_fields_on_update(self, client: TestClient) -> None:
        env_id = environment(client)
        created = create(client, "ssh", environment_values={env_id: {"host": "h1"}})
        region = {"type": "string", "secret": False, "value": "eu-west"}

        response = client.put(
            f"/profiles/{created['id']}",
            json={"environment_values": {env_id: {"host": "h1", "region": region}}},
        )

        assert response.status_code == 200, response.text
        again = read(client, created["id"])
        assert again["type"] == "ssh"
        assert again["environment_values"][env_id]["region"] == region

    def test_an_extra_field_is_checked_for_its_own_value_type(self, client: TestClient) -> None:
        env_id = environment(client)
        name = unique("TR-prof-refused")
        retries = {"type": "integer", "secret": False, "value": "many"}

        response = client.post(
            "/profiles",
            json={
                "name": name,
                "type": "database",
                "tags": [],
                "environment_values": {env_id: {"host": "db", "retries": retries}},
            },
        )

        assert response.status_code == 400, response.text
        assert response.json()["error"]["message"] == (
            "Configuration validation failed at 'config.retries': expected integer, got string"
        )


class TestProfileTypeChange:
    """A typed profile's type changes only to custom, keeping each declared secret sealed."""

    def test_a_typed_profile_converts_to_custom(self, client: TestClient) -> None:
        env_id = environment(client)
        created = create(client, "ssh", environment_values={env_id: {"host": "h1"}})
        assert created["type"] == "ssh"

        response = client.put(f"/profiles/{created['id']}", json={"type": "custom"})

        assert response.status_code == 200, response.text
        assert response.json()["data"]["type"] == "custom"
        assert read(client, created["id"])["type"] == "custom"
        assert inner(read(client, created["id"])["environment_values"][env_id]["host"]) == "h1"

    @pytest.mark.parametrize(
        ("profile_type", "values", "field"),
        [
            pytest.param("ssh", {"host": "h1"}, "passphrase", id="ssh passphrase"),
            pytest.param(
                "http", {"base_url": "https://api.example.com"}, "auth_password", id="http"
            ),
        ],
    )
    def test_conversion_keeps_each_declared_secret_sealed_and_masked(
        self, client: TestClient, profile_type: str, values: dict[str, Any], field: str
    ) -> None:
        env_id = environment(client)
        created = create(
            client,
            profile_type,
            environment_values={env_id: {**values, field: "declared-classified-1"}},
        )
        assert is_secret_envelope(inner(stored(created["id"])["environment_values"][env_id][field]))

        response = client.put(f"/profiles/{created['id']}", json={"type": "custom"})

        assert response.status_code == 200, response.text
        assert response.json()["data"]["type"] == "custom"
        shown = read(client, created["id"])["environment_values"][env_id][field]
        assert inner(shown) == MASK_PLACEHOLDER
        assert is_secret_envelope(inner(stored(created["id"])["environment_values"][env_id][field]))
        assert run_value(created["id"], env_id, field) == "declared-classified-1"
        assert field in run_secret_fields(created["id"], env_id)

    def test_conversion_from_the_form_keeps_every_value(self, client: TestClient) -> None:
        env_id = environment(client)
        created = create(
            client,
            "ssh",
            environment_values={env_id: {"host": "h1", "passphrase": "pass-classified-2"}},
        )
        echoed = read(client, created["id"])["environment_values"][env_id]
        assert echoed["passphrase"] == MASK_PLACEHOLDER

        response = client.put(
            f"/profiles/{created['id']}",
            json={
                "type": "custom",
                "environment_values": {
                    env_id: {
                        "host": {"type": "string", "secret": False, "value": "h1"},
                        "passphrase": {
                            "type": "string",
                            "secret": True,
                            "value": MASK_PLACEHOLDER,
                        },
                    }
                },
            },
        )

        assert response.status_code == 200, response.text
        assert response.json()["data"]["type"] == "custom"
        assert run_value(created["id"], env_id, "passphrase") == "pass-classified-2"
        assert inner(read(client, created["id"])["environment_values"][env_id]["passphrase"]) == (
            MASK_PLACEHOLDER
        )

    def test_conversion_keeps_a_declared_field_stored_as_a_typed_wrapper(
        self, client: TestClient
    ) -> None:
        env_id = environment(client)
        port = {"type": "integer", "secret": False, "value": 22}
        passphrase = {"type": "string", "secret": True, "value": "wrapped-classified-3"}
        created = create(
            client,
            "ssh",
            environment_values={env_id: {"host": "h1", "port": port, "passphrase": passphrase}},
        )
        before = stored(created["id"])["environment_values"][env_id]
        assert before["port"]["type"] == "integer"
        assert inner(before["port"]) == 22
        assert before["passphrase"]["secret"] is True
        assert is_secret_envelope(inner(before["passphrase"]))

        response = client.put(f"/profiles/{created['id']}", json={"type": "custom"})

        assert response.status_code == 200, response.text
        after = stored(created["id"])["environment_values"][env_id]
        assert after["port"] == before["port"]
        assert after["passphrase"] == before["passphrase"]
        shown = read(client, created["id"])["environment_values"][env_id]["passphrase"]
        assert inner(shown) == MASK_PLACEHOLDER
        assert run_value(created["id"], env_id, "passphrase") == "wrapped-classified-3"
        assert "passphrase" in run_secret_fields(created["id"], env_id)

    def test_sending_the_current_type_is_no_change(self, client: TestClient) -> None:
        env_id = environment(client)
        created = create(client, "ssh", environment_values={env_id: {"host": "h1"}})

        response = client.put(
            f"/profiles/{created['id']}", json={"type": "ssh", "description": "kept"}
        )

        assert response.status_code == 200, response.text
        again = read(client, created["id"])
        assert again["type"] == "ssh"
        assert again["description"] == "kept"

    @pytest.mark.parametrize(
        ("from_type", "to_type", "values"),
        [
            pytest.param("ssh", "database", {"host": "h1"}, id="ssh to database"),
            pytest.param("database", "http", {"host": "db"}, id="database to http"),
            pytest.param(
                "custom",
                "ssh",
                {"host": {"type": "string", "secret": False, "value": "h1"}},
                id="custom to ssh",
            ),
        ],
    )
    def test_any_other_type_change_is_refused(
        self, client: TestClient, from_type: str, to_type: str, values: dict[str, Any]
    ) -> None:
        env_id = environment(client)
        created = create(client, from_type, environment_values={env_id: values})

        response = client.put(f"/profiles/{created['id']}", json={"type": to_type})

        assert response.status_code == 400, response.text
        assert response.json()["error"]["message"] == TYPE_CHANGE_REFUSED
        assert read(client, created["id"])["type"] == from_type

    def test_a_profile_in_use_converts_to_custom(self, client: TestClient) -> None:
        env_id = environment(client)
        created = create(client, "ssh", environment_values={env_id: {"host": "h1"}})
        bind_in_a_test(client, created)
        assert read(client, created["id"])["usage"] == 1

        response = client.put(f"/profiles/{created['id']}", json={"type": "custom"})

        assert response.status_code == 200, response.text
        assert read(client, created["id"])["type"] == "custom"


class TestSshPort:
    """An SSH profile's port takes 1..65535, like a database profile's (REQ-5.2.4.8)."""

    @pytest.mark.parametrize("port", [70000, 0, "70000"], ids=["70000", "0", "digits 70000"])
    @pytest.mark.parametrize("place", ["config", "environment_values"])
    def test_an_ssh_port_out_of_range_is_refused_on_create(
        self, client: TestClient, port: Any, place: str
    ) -> None:
        env_id = environment(client)
        name = unique("TR-ssh-refused")
        row = {"host": "h1", "port": port}
        body: dict[str, Any] = (
            {"config": row} if place == "config" else {"environment_values": {env_id: row}}
        )

        response = client.post("/profiles", json={"name": name, "type": "ssh", "tags": [], **body})

        assert response.status_code == 400, response.text
        assert response.json()["error"]["message"] == PORT_REFUSED
        listed = client.get(f"/profiles?search={name}").json()["data"]
        assert [p for p in listed if p["name"] == name] == []

    @pytest.mark.parametrize("port", [70000, 0])
    def test_an_ssh_port_out_of_range_is_refused_on_update(
        self, client: TestClient, port: int
    ) -> None:
        env_id = environment(client)
        created = create(client, "ssh", environment_values={env_id: {"host": "h1", "port": 22}})

        response = client.put(
            f"/profiles/{created['id']}",
            json={"environment_values": {env_id: {"host": "h1", "port": port}}},
        )

        assert response.status_code == 400, response.text
        assert response.json()["error"]["message"] == PORT_REFUSED
        assert read(client, created["id"])["environment_values"][env_id]["port"] == 22

    @pytest.mark.parametrize("port", [1, 22, 65535])
    def test_an_ssh_port_in_range_is_kept(self, client: TestClient, port: int) -> None:
        env_id = environment(client)

        created = create(client, "ssh", environment_values={env_id: {"host": "h1", "port": port}})

        assert read(client, created["id"])["environment_values"][env_id]["port"] == port


class TestCreateChecksConfig:
    """Create checks `config` and every environment's values, even when both are sent."""

    def test_a_bad_config_value_is_refused_beside_environment_values(
        self, client: TestClient
    ) -> None:
        env_id = environment(client)
        name = unique("TR-db-refused")

        response = client.post(
            "/profiles",
            json={
                "name": name,
                "type": "database",
                "tags": [],
                "config": {"host": "db", "port": 70000},
                "environment_values": {env_id: {"host": "db"}},
            },
        )

        assert response.status_code == 400, response.text
        assert response.json()["error"]["message"] == PORT_REFUSED
        listed = client.get(f"/profiles?search={name}").json()["data"]
        assert [p for p in listed if p["name"] == name] == []

    def test_a_bad_environment_value_is_refused_beside_config(self, client: TestClient) -> None:
        env_id = environment(client)
        name = unique("TR-db-refused")

        response = client.post(
            "/profiles",
            json={
                "name": name,
                "type": "database",
                "tags": [],
                "config": {"host": "db", "port": 5432},
                "environment_values": {env_id: {"host": "db", "port": 0}},
            },
        )

        assert response.status_code == 400, response.text
        assert response.json()["error"]["message"] == PORT_REFUSED


class TestDeclaredSecretAlwaysSealed:
    """A declared secret of a typed profile is stored sealed and shown masked (REQ-5.2.4.8)."""

    @pytest.mark.parametrize(
        ("profile_type", "field"),
        [
            pytest.param("ssh", "passphrase", id="ssh passphrase"),
            pytest.param("ssh", "password", id="ssh password"),
            pytest.param("http", "auth_token", id="http auth_token"),
            pytest.param("database", "password", id="database password"),
        ],
    )
    def test_a_declared_secret_sent_not_secret_is_sealed_on_create(
        self, client: TestClient, profile_type: str, field: str
    ) -> None:
        env_id = environment(client)
        wrapper = {"type": "string", "secret": False, "value": "declared-classified-3"}

        created = create(client, profile_type, environment_values={env_id: {field: wrapper}})

        assert inner(created["environment_values"][env_id][field]) == MASK_PLACEHOLDER
        assert is_secret_envelope(inner(stored(created["id"])["environment_values"][env_id][field]))
        assert inner(read(client, created["id"])["environment_values"][env_id][field]) == (
            MASK_PLACEHOLDER
        )
        assert field in run_secret_fields(created["id"], env_id)
        assert run_value(created["id"], env_id, field) == "declared-classified-3"

    def test_a_declared_secret_sent_not_secret_in_config_is_sealed(
        self, client: TestClient
    ) -> None:
        wrapper = {"type": "string", "secret": False, "value": "config-classified-4"}

        created = create(client, "ssh", config={"host": "h1", "passphrase": wrapper})

        assert inner(created["config"]["passphrase"]) == MASK_PLACEHOLDER
        assert is_secret_envelope(inner(stored(created["id"])["config"]["passphrase"]))
        assert run_value(created["id"], "", "passphrase") == "config-classified-4"

    def test_a_declared_secret_sent_not_secret_is_sealed_on_update(
        self, client: TestClient
    ) -> None:
        env_id = environment(client)
        created = create(client, "ssh", environment_values={env_id: {"host": "h1"}})
        wrapper = {"type": "string", "secret": False, "value": "update-classified-5"}

        response = client.put(
            f"/profiles/{created['id']}",
            json={"environment_values": {env_id: {"host": "h1", "passphrase": wrapper}}},
        )

        assert response.status_code == 200, response.text
        shown = response.json()["data"]["environment_values"][env_id]["passphrase"]
        assert inner(shown) == MASK_PLACEHOLDER
        assert is_secret_envelope(
            inner(stored(created["id"])["environment_values"][env_id]["passphrase"])
        )

    def test_an_extra_field_sent_not_secret_stays_plain(self, client: TestClient) -> None:
        env_id = environment(client)
        region = {"type": "string", "secret": False, "value": "eu-west"}

        created = create(client, "ssh", environment_values={env_id: {"region": region}})

        assert stored(created["id"])["environment_values"][env_id]["region"] == region
        assert read(client, created["id"])["environment_values"][env_id]["region"] == region
