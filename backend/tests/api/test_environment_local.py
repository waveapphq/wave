"""The built-in Local Environment (REQ-4.7.10)."""

import os
from collections.abc import Generator
from typing import Any
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from tests.api.backup_support import (  # noqa: F401
    apply_plan,
    build_plan,
    empty_store_fixture,
    make_environment,
    preview_of,
)
from tests.api.error_reply_support import assert_error_reply
from wavecore.api.exceptions import ConflictException
from wavecore.api.services.environments import service as environment_service

LOCAL_ID = "00000000-0000-0000-0000-000000000001"
CANNOT_DELETE = "Local is built in and cannot be deleted"
CANNOT_RENAME = "Local is built in and cannot be renamed"
STAGING_ID = "22222222-2222-2222-2222-222222222222"


def _reset_admin_state() -> None:
    from wavecore.api.routes.admin import routes as admin_routes

    admin_routes._admin_enabled = False
    admin_routes._admin_enabled_at = None
    admin_routes._admin_reason = None


@pytest.fixture
def client() -> TestClient:
    from wavecore.api.app import app

    return TestClient(app)


@pytest.fixture
def admin_client() -> Generator[TestClient, None, None]:
    _reset_admin_state()
    with patch.dict(os.environ, {"WAVE_ADMIN_ALLOWED": "true"}):
        from wavecore.api.app import app

        admin = TestClient(app)
        assert admin.post("/admin/enable", json={"reason": "Local tests"}).status_code == 200
        yield admin
    _reset_admin_state()


def _names_and_ids() -> list[tuple[str, str]]:
    return [(env["name"], env["id"]) for env in environment_service.list_environment_names()]


def _local_rows(client: TestClient) -> list[dict[str, Any]]:
    rows = client.get("/environments", params={"per_page": 100}).json()["data"]
    return [row for row in rows if row["id"] == LOCAL_ID]


class TestLocalIsAlwaysThere:
    """Every read of the Environments store includes Local, with its fixed id."""

    def test_a_fresh_store_lists_local_with_the_fixed_id(self, client: TestClient) -> None:
        environment_service._clear_storage()

        rows = _local_rows(client)

        assert [(row["name"], row["tags"]) for row in rows] == [("Local", [])]
        assert ("Local", LOCAL_ID) in _names_and_ids()

    def test_local_has_no_description_and_no_tags(self, client: TestClient) -> None:
        environment_service._clear_storage()

        response = client.get(f"/environments/{LOCAL_ID}")

        assert response.status_code == 200, response.text
        local = response.json()["data"]
        assert (local["id"], local["name"]) == (LOCAL_ID, "Local")
        assert local["description"] == ""
        assert local["tags"] == []

    def test_local_stays_after_another_reconcile(self) -> None:
        environment_service._clear_storage()
        environment_service.list_environments()

        environment_service._reconcile_cache()

        assert environment_service.get_environment(LOCAL_ID) is not None
        assert _names_and_ids().count(("Local", LOCAL_ID)) == 1

    def test_local_is_listed_after_an_admin_reset_of_environments(
        self, admin_client: TestClient
    ) -> None:
        environment_service.create_environment("Staging")
        assert "Staging" in [name for name, _ in _names_and_ids()]

        reset = admin_client.post("/admin/reset", json={"confirm": True, "scope": ["environments"]})

        assert reset.status_code == 200
        assert [(row["name"], row["id"]) for row in _local_rows(admin_client)] == [
            ("Local", LOCAL_ID)
        ]
        assert "Staging" not in [name for name, _ in _names_and_ids()]

    def test_a_second_environment_named_local_is_refused(self) -> None:
        environment_service._clear_storage()

        with pytest.raises(ConflictException) as exc_info:
            environment_service.create_environment("Local")

        assert exc_info.value.message == "Environment with name 'Local' already exists"


@pytest.mark.usefixtures("empty_store")
class TestLocalAfterARestore:
    """A restore keeps Local, and a backup from another WAVE meets the same Local."""

    def test_local_is_listed_after_a_restore_of_other_environments(self) -> None:
        plan = build_plan({"environments": [make_environment("Staging", STAGING_ID)]})

        result = apply_plan(plan)

        assert result is not None
        assert ("Staging", STAGING_ID) in _names_and_ids()
        assert ("Local", LOCAL_ID) in _names_and_ids()

    def test_the_preview_lists_local_from_another_wave_as_already_here(self) -> None:
        backup_local = make_environment("Local", LOCAL_ID, description="")

        preview = preview_of(build_plan({"environments": [backup_local]}))

        assert preview["environments"]["items"] == [
            {"name": "Local", "status": "conflict", "reason": "Already in this WAVE"}
        ]

    def test_an_overwrite_from_another_wave_keeps_local_named_local(self) -> None:
        backup_local = make_environment("Local", LOCAL_ID, description="Laptop")
        plan = build_plan({"environments": [backup_local]}, conflict_resolution="overwrite")

        apply_plan(plan)

        assert _names_and_ids().count(("Local", LOCAL_ID)) == 1
        assert environment_service.get_environment(LOCAL_ID)["description"] == "Laptop"


class TestLocalCannotBeDeleted:
    """Delete of Local is refused with 409 on every path, and Local stays."""

    def test_the_service_refuses_the_delete(self) -> None:
        environment_service._clear_storage()
        assert environment_service.get_environment(LOCAL_ID) is not None

        with pytest.raises(ConflictException) as exc_info:
            environment_service.delete_environment(LOCAL_ID)

        assert exc_info.value.message == CANNOT_DELETE
        assert environment_service.get_environment(LOCAL_ID) is not None

    def test_the_delete_endpoint_answers_409(self, client: TestClient) -> None:
        environment_service._clear_storage()
        assert len(_local_rows(client)) == 1

        response = client.delete(f"/environments/{LOCAL_ID}")

        assert_error_reply(response, 409, "CONFLICT", CANNOT_DELETE)
        assert len(_local_rows(client)) == 1

    def test_a_mass_delete_refuses_local_and_deletes_the_others(self, client: TestClient) -> None:
        environment_service._clear_storage()
        staging = environment_service.create_environment("Staging")
        assert len(_local_rows(client)) == 1

        answers = [client.delete(f"/environments/{env_id}") for env_id in (staging["id"], LOCAL_ID)]

        assert answers[0].status_code == 204
        assert_error_reply(answers[1], 409, "CONFLICT", CANNOT_DELETE)
        assert [name for name, _ in _names_and_ids()].count("Staging") == 0
        assert len(_local_rows(client)) == 1

    def test_the_admin_bulk_delete_answers_409(self, admin_client: TestClient) -> None:
        environment_service._clear_storage()
        assert len(_local_rows(admin_client)) == 1

        response = admin_client.post(
            "/admin/bulk/environments",
            json={"operations": [{"op": "delete", "entity": {"id": LOCAL_ID}}]},
        )

        assert_error_reply(response, 409, "CONFLICT", CANNOT_DELETE)
        assert len(_local_rows(admin_client)) == 1


class TestLocalCannotBeRenamed:
    """A name change of Local is refused with 409; its description and tags stay editable."""

    def test_the_service_refuses_the_rename(self) -> None:
        environment_service._clear_storage()
        assert environment_service.get_environment(LOCAL_ID) is not None

        with pytest.raises(ConflictException) as exc_info:
            environment_service.update_environment(LOCAL_ID, name="Home")

        assert exc_info.value.message == CANNOT_RENAME
        assert environment_service.get_environment(LOCAL_ID)["name"] == "Local"

    def test_the_update_endpoint_answers_409(self, client: TestClient) -> None:
        environment_service._clear_storage()
        assert len(_local_rows(client)) == 1

        response = client.put(f"/environments/{LOCAL_ID}", json={"name": "Home"})

        assert_error_reply(response, 409, "CONFLICT", CANNOT_RENAME)
        assert [row["name"] for row in _local_rows(client)] == ["Local"]

    def test_description_and_tags_save_with_the_name_unchanged(self, client: TestClient) -> None:
        environment_service._clear_storage()
        assert len(_local_rows(client)) == 1

        response = client.put(
            f"/environments/{LOCAL_ID}",
            json={"name": "Local", "description": "My laptop", "tags": ["dev"]},
        )

        assert response.status_code == 200
        saved = client.get(f"/environments/{LOCAL_ID}").json()["data"]
        assert (saved["name"], saved["description"], saved["tags"]) == (
            "Local",
            "My laptop",
            ["dev"],
        )

    @pytest.mark.parametrize("op", ["modify", "replace"])
    def test_an_admin_bulk_rename_answers_409(self, admin_client: TestClient, op: str) -> None:
        environment_service._clear_storage()
        assert len(_local_rows(admin_client)) == 1

        response = admin_client.post(
            "/admin/bulk/environments",
            json={"operations": [{"op": op, "entity": {"id": LOCAL_ID, "name": "Home"}}]},
        )

        assert_error_reply(response, 409, "CONFLICT", CANNOT_RENAME)
        assert [row["name"] for row in _local_rows(admin_client)] == ["Local"]


class TestLocalOverMcp:
    """The assistant's Environment list shows Local as a plain row."""

    def test_list_environments_holds_local_with_the_fields_of_any_row(self) -> None:
        from wavecore.mcp.tools import discover

        environment_service._clear_storage()
        environment_service.create_environment("Staging")

        rows = {row["name"]: row for row in discover.list_environments()}

        assert rows["Local"]["id"] == LOCAL_ID
        assert set(rows["Local"]) == set(rows["Staging"])
