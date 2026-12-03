"""Suite membership, variable collisions and the suite delete cascade through the API."""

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


def unique(name: str) -> str:
    return f"{name} {uuid.uuid4().hex[:6]}"


def new_test(client: TestClient, name: str) -> str:
    response = client.post(
        "/tests",
        json={
            "name": unique(name),
            "version": "1.0.0",
            "workflow": {"nodes": [], "edges": []},
            "variables": {},
            "metadata": {},
        },
    )
    assert response.status_code == 201, response.text
    return str(response.json()["data"]["id"])


def new_suite(client: TestClient, name: str, **fields: Any) -> str:
    response = client.post("/suites", json={"name": unique(name), **fields})
    assert response.status_code == 201, response.text
    return str(response.json()["data"]["id"])


def suite_with_variable(client: TestClient, name: str, variable: dict[str, Any]) -> str:
    suite_id = new_suite(client, name)
    response = client.put(f"/suites/{suite_id}/variables", json={"timeout": variable})
    assert response.status_code == 200, response.text
    return suite_id


def add_test(client: TestClient, suite_id: str, test_id: str) -> Any:
    return client.post(f"/suites/{suite_id}/tests", json={"test_id": test_id})


class TestSuiteDeleteCascade:
    def test_deleting_a_suite_removes_it_from_its_regression_and_keeps_its_tests(
        self, client: TestClient
    ) -> None:
        in_deleted = new_test(client, "cascade-test-deleted")
        in_kept = new_test(client, "cascade-test-kept")
        deleted = new_suite(client, "cascade-deleted-suite", tests=[in_deleted])
        kept = new_suite(client, "cascade-kept-suite", tests=[in_kept])
        created = client.post(
            "/regressions", json={"name": unique("cascade-regression"), "suites": [deleted, kept]}
        )
        assert created.status_code == 201, created.text
        regression_id = created.json()["data"]["id"]
        before = client.get(f"/regressions/{regression_id}").json()["data"]["suites"]
        assert set(before) == {deleted, kept}

        response = client.delete(f"/suites/{deleted}")

        assert response.status_code == 204
        assert client.get(f"/suites/{deleted}").status_code == 404
        assert client.get(f"/regressions/{regression_id}").json()["data"]["suites"] == [kept]
        assert client.get(f"/tests/{in_deleted}").status_code == 200
        assert client.get(f"/tests/{in_kept}").status_code == 200


class TestSuiteUpdateCollisions:
    def test_a_variable_type_change_that_collides_is_refused(self, client: TestClient) -> None:
        test_id = new_test(client, "Update Collision Test")
        s1 = new_suite(
            client,
            "Update Collision S1",
            tests=[test_id],
            variables={"env": {"type": "string", "value": "dev"}},
        )
        new_suite(
            client,
            "Update Collision S2",
            tests=[test_id],
            variables={"env": {"type": "string", "value": "prod"}},
        )

        response = client.put(
            f"/suites/{s1}", json={"variables": {"env": {"type": "integer", "value": 1}}}
        )

        assert response.status_code == 409, response.text
        error = response.json()["error"]
        assert "collision" in error["message"]
        assert error["details"]["collisions"][0]["variable"] == "env"

    def test_a_membership_change_that_collides_is_refused(self, client: TestClient) -> None:
        test_id = new_test(client, "Membership Collision Test")
        new_suite(
            client,
            "Membership Collision S1",
            tests=[test_id],
            variables={"env": {"type": "integer", "value": 1}},
        )
        s2 = new_suite(
            client, "Membership Collision S2", variables={"env": {"type": "string", "value": "dev"}}
        )

        response = client.put(f"/suites/{s2}", json={"tests": [test_id]})

        assert response.status_code == 409, response.text
        error = response.json()["error"]
        assert "collision" in error["message"]
        assert test_id in error["details"]["conflicting_test_ids"]

    def test_a_variable_update_of_the_same_type_is_taken(self, client: TestClient) -> None:
        test_id = new_test(client, "Update Collision Test")
        s1 = new_suite(
            client,
            "Update Collision S1",
            tests=[test_id],
            variables={"env": {"type": "string", "value": "dev"}},
        )
        new_suite(
            client,
            "Update Collision S2",
            tests=[test_id],
            variables={"env": {"type": "string", "value": "prod"}},
        )

        response = client.put(
            f"/suites/{s1}", json={"variables": {"env": {"type": "string", "value": "staging"}}}
        )

        assert response.status_code == 200, response.text


class TestAddingATestToASuite:
    def test_a_test_whose_suites_disagree_on_a_type_is_refused(self, client: TestClient) -> None:
        suite_a = suite_with_variable(client, "Collision Suite A", {"type": "integer", "value": 30})
        suite_b = suite_with_variable(
            client, "Collision Suite B", {"type": "string", "value": "30s"}
        )
        test_id = new_test(client, "Collision Test")
        assert add_test(client, suite_a, test_id).status_code in (200, 201)

        response = add_test(client, suite_b, test_id)

        assert response.status_code == 409, response.text
        assert "collision" in response.json()["error"]["message"].lower()

    def test_a_test_whose_suites_agree_on_a_type_is_added(self, client: TestClient) -> None:
        suite_a = suite_with_variable(client, "Collision Suite A", {"type": "integer", "value": 30})
        suite_c = suite_with_variable(client, "Collision Suite C", {"type": "integer", "value": 60})
        test_id = new_test(client, "Collision Test")
        assert add_test(client, suite_a, test_id).status_code in (200, 201)

        response = add_test(client, suite_c, test_id)

        assert response.status_code in (200, 201), response.text
