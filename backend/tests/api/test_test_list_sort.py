"""Tests list sort by Tags (REQ-5.2.1.35)."""

import pytest
from fastapi.testclient import TestClient

from wavecore.api.services.tests import service as test_service

_TAGS_BY_NAME = {
    "Nightly": ["Nightly"],
    "Untagged": [],
    "Smoke": ["smoke", "Alpha"],
    "Beta": ["beta"],
}


@pytest.fixture(autouse=True)
def _empty_storage() -> None:
    from wavecore.api.services.relations import service as relation_service
    from wavecore.api.services.suites import _storage as _suite_storage

    test_service._clear_storage()
    _suite_storage._clear_storage()
    relation_service._test_to_suites.clear()
    relation_service._initialized = False


@pytest.fixture
def tagged_tests() -> None:
    for name, tags in _TAGS_BY_NAME.items():
        test_service.create_test({"name": name, "metadata": {"tags": tags}})
    stored = {t["name"]: t["metadata"]["tags"] for t in test_service.list_tests()["tests"]}
    assert stored == _TAGS_BY_NAME


@pytest.mark.usefixtures("tagged_tests")
class TestTestListSortByTags:
    def test_service_sorts_tags_ascending_with_no_tags_first(self) -> None:
        result = test_service.list_tests(sort_by="tags", sort_order="asc")

        assert [t["name"] for t in result["tests"]] == ["Untagged", "Smoke", "Beta", "Nightly"]

    def test_service_sorts_tags_descending_with_no_tags_last(self) -> None:
        result = test_service.list_tests(sort_by="tags", sort_order="desc")

        assert [t["name"] for t in result["tests"]] == ["Nightly", "Beta", "Smoke", "Untagged"]

    def test_route_sorts_by_tags(self) -> None:
        from wavecore.api.app import app

        response = TestClient(app).get("/tests?sort_by=tags&sort_order=asc")

        assert response.status_code == 200
        assert [t["name"] for t in response.json()["data"]] == [
            "Untagged",
            "Smoke",
            "Beta",
            "Nightly",
        ]
