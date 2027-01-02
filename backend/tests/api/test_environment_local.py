"""The built-in Local Environment (REQ-4.7.10)."""

import os
from collections.abc import Generator
from pathlib import Path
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


_HERE_LOCAL = {"description": "Laptop", "tags": ["dev"]}
_BACKUP_LOCALS = {
    "same": {"description": "Laptop", "tags": ["dev"]},
    "another description": {"description": "Desktop", "tags": ["dev"]},
    "other tags": {"description": "Laptop", "tags": ["ci", "dev"]},
}
_LOCAL_CONFLICT = {"name": "Local", "status": "conflict", "reason": "Already in this WAVE"}
_LOCAL_SKIPPED = {"name": "Local", "status": "skipped", "reason": "Already in this WAVE"}
_CHOICES = ("skip", "overwrite", "rename")
_BACKUP_LOCAL_IDS = {"by its id": LOCAL_ID, "by its name": "33333333-3333-3333-3333-333333333333"}


class TestTheBackupLocalMeetsThisLocal:
    """The backup's Local is never copied: it is skipped when equal, else updates this Local."""

    @pytest.fixture(autouse=True)
    def _this_local(self, empty_store: Path) -> None:
        environment_service.update_environment(LOCAL_ID, **_HERE_LOCAL)

    @staticmethod
    def _plan(case: str, choice: str, backup_id: str = LOCAL_ID) -> Any:
        backup_local = make_environment("Local", backup_id, **_BACKUP_LOCALS[case])
        return build_plan({"environments": [backup_local]}, conflict_resolution=choice)

    @staticmethod
    def _stored_local() -> dict[str, Any]:
        local = environment_service.get_environment(LOCAL_ID)
        return {"description": local["description"], "tags": local["tags"]}

    @pytest.mark.parametrize("choice", _CHOICES)
    @pytest.mark.parametrize("case", list(_BACKUP_LOCALS))
    def test_the_preview_lists_the_backup_local_as_already_here(
        self, case: str, choice: str
    ) -> None:
        part = preview_of(self._plan(case, choice))["environments"]

        assert (part["total"], part["ok"], part["conflicts"], part["fatal"]) == (1, 0, 1, 0)
        assert part["items"] == [_LOCAL_CONFLICT]

    @pytest.mark.parametrize("choice", _CHOICES)
    def test_an_equal_backup_local_is_skipped_and_this_local_stays(self, choice: str) -> None:
        result = apply_plan(self._plan("same", choice))

        assert result["environments"] == {
            "imported": 0,
            "skipped": 1,
            "fatal": 0,
            "items": [_LOCAL_SKIPPED],
        }
        assert _names_and_ids() == [("Local", LOCAL_ID)]
        assert self._stored_local() == _HERE_LOCAL

    @pytest.mark.parametrize("choice", _CHOICES)
    @pytest.mark.parametrize("case", ["another description", "other tags"])
    def test_a_different_backup_local_updates_this_local_in_place(
        self, case: str, choice: str
    ) -> None:
        result = apply_plan(self._plan(case, choice))

        assert result["environments"] == {"imported": 1, "skipped": 0, "fatal": 0, "items": []}
        assert _names_and_ids() == [("Local", LOCAL_ID)]
        assert self._stored_local() == _BACKUP_LOCALS[case]

    @pytest.mark.parametrize("choice", _CHOICES)
    @pytest.mark.parametrize(
        "backup_id", list(_BACKUP_LOCAL_IDS.values()), ids=list(_BACKUP_LOCAL_IDS)
    )
    def test_a_profile_of_the_backup_local_points_at_this_local(
        self, choice: str, backup_id: str
    ) -> None:
        plan = self._plan("another description", choice, backup_id)

        assert plan.id_maps["environments"] == {backup_id: LOCAL_ID}
        apply_plan(plan)
        assert _names_and_ids() == [("Local", LOCAL_ID)]
        assert self._stored_local() == _BACKUP_LOCALS["another description"]

    def test_a_different_backup_local_keeps_the_created_time_of_this_local(self) -> None:
        created = environment_service.get_environment(LOCAL_ID)["created_at"]

        apply_plan(self._plan("other tags", "overwrite"))

        assert environment_service.get_environment(LOCAL_ID)["created_at"] == created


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
