"""A running or paused test refuses delete and names itself (REQ-5.2.1.35)."""

import uuid

import pytest
from fastapi.testclient import TestClient

from wavecore.api.exceptions import ConflictException
from wavecore.api.services.tests import service as test_service


@pytest.fixture(autouse=True)
def _empty_storage() -> None:
    from wavecore.api.services.relations import service as relation_service
    from wavecore.api.services.suites import _storage as _suite_storage

    test_service._clear_storage()
    _suite_storage._clear_storage()
    relation_service._test_to_suites.clear()
    relation_service._initialized = False


def _hold_in_workbench(test_id: str, status: str, monkeypatch: pytest.MonkeyPatch) -> str:
    from wavecore.api.services.workbench import _common as workbench_common

    session_id = str(uuid.uuid4())
    monkeypatch.setitem(
        workbench_common._workbench_sessions,
        session_id,
        {"session_id": session_id, "test_id": test_id, "status": status},
    )
    return session_id


@pytest.mark.parametrize("status", ["running", "paused"])
class TestDeleteRefusalNamesTheTest:
    def test_single_delete_names_the_test(
        self, status: str, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        test_id = test_service.create_test({"name": "Login smoke"})["id"]
        session_id = _hold_in_workbench(test_id, status, monkeypatch)

        with pytest.raises(
            ConflictException, match=r'^Cannot delete test "Login smoke": it is running$'
        ) as exc_info:
            test_service.delete_test(test_id)

        assert exc_info.value.details == {"execution_ids": [session_id]}
        assert test_service.get_test(test_id) is not None

    def test_bulk_delete_deletes_the_others_and_names_the_refused_test(
        self, status: str, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from wavecore.api.app import app

        free_id = test_service.create_test({"name": "Checkout flow"})["id"]
        held_id = test_service.create_test({"name": "Login smoke"})["id"]
        _hold_in_workbench(held_id, status, monkeypatch)

        response = TestClient(app).request("DELETE", "/tests/batch", json=[free_id, held_id])

        assert response.status_code == 200
        assert response.json() == {
            "deleted": [free_id],
            "failed": [{"index": 1, "error": 'Cannot delete test "Login smoke": it is running'}],
        }
        assert test_service.get_test(free_id) is None
        assert test_service.get_test(held_id) is not None
