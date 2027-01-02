"""Regressions list sort by every column it shows (REQ-5.2.1.37)."""

from collections.abc import Iterator
from typing import Any
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from wavecore.api.services.regressions import _storage as _reg_storage
from wavecore.api.services.regressions import service as regression_service

_TAGGED = [
    {"id": "r-nightly", "name": "Nightly", "version": "1.0", "tags": ["Nightly"]},
    {"id": "r-none", "name": "Untagged", "version": "1.0", "tags": []},
    {"id": "r-smoke", "name": "Smoke", "version": "1.0", "tags": ["smoke", "Alpha"]},
    {"id": "r-beta", "name": "Beta", "version": "1.0", "tags": ["beta"]},
]

_DATED = [
    {
        "id": "r-mid",
        "name": "Mid",
        "version": "1.0",
        "tags": [],
        "created_at": "2026-02-01T00:00:00+00:00",
        "updated_at": "2026-05-01T00:00:00+00:00",
    },
    {
        "id": "r-old",
        "name": "Old",
        "version": "1.0",
        "tags": [],
        "created_at": "2026-01-01T00:00:00+00:00",
        "updated_at": "2026-06-01T00:00:00+00:00",
    },
    {
        "id": "r-new",
        "name": "New",
        "version": "1.0",
        "tags": [],
        "created_at": "2026-03-01T00:00:00+00:00",
        "updated_at": "2026-04-01T00:00:00+00:00",
    },
]


@pytest.fixture
def client() -> TestClient:
    from wavecore.api.app import app

    return TestClient(app)


@pytest.fixture
def stored() -> Iterator[list[dict[str, Any]]]:
    """The regressions the list reads; each test fills it."""
    regressions: list[dict[str, Any]] = []
    with (
        patch.object(regression_service, "_list_all_regressions", return_value=regressions),
        patch.object(_reg_storage, "_get_regression_tests_count", return_value=0),
        patch.object(regression_service, "_batch_regression_execution_info", return_value={}),
    ):
        yield regressions


def _names(client: TestClient, sort: str) -> list[str]:
    response = client.get(f"/regressions?sort={sort}")
    assert response.status_code == 200, response.json()
    return [r["name"] for r in response.json()["data"]]


class TestRegressionListSortByTags:
    def test_service_sorts_tags_joined_and_lowercased(self, stored: list[dict[str, Any]]) -> None:
        stored.extend(_TAGGED)
        assert [r["tags"] for r in regression_service.list_regressions()["regressions"]] == [
            ["Nightly"],
            [],
            ["smoke", "Alpha"],
            ["beta"],
        ]

        result = regression_service.list_regressions(sort_by="tags", sort_direction="asc")

        assert [r["name"] for r in result["regressions"]] == [
            "Untagged",
            "Smoke",
            "Beta",
            "Nightly",
        ]

    def test_service_tags_descending_puts_no_tags_last(self, stored: list[dict[str, Any]]) -> None:
        stored.extend(_TAGGED)

        result = regression_service.list_regressions(sort_by="tags", sort_direction="desc")

        assert [r["name"] for r in result["regressions"]] == [
            "Nightly",
            "Beta",
            "Smoke",
            "Untagged",
        ]

    def test_route_sorts_by_tags_ascending(
        self, client: TestClient, stored: list[dict[str, Any]]
    ) -> None:
        stored.extend(_TAGGED)

        assert _names(client, "tags:asc") == ["Untagged", "Smoke", "Beta", "Nightly"]

    def test_route_sorts_by_tags_descending(
        self, client: TestClient, stored: list[dict[str, Any]]
    ) -> None:
        stored.extend(_TAGGED)

        assert _names(client, "tags:desc") == ["Nightly", "Beta", "Smoke", "Untagged"]


class TestRegressionListSortByDates:
    @pytest.mark.parametrize(
        ("sort", "expected"),
        [
            ("created_at:asc", ["Old", "Mid", "New"]),
            ("created_at:desc", ["New", "Mid", "Old"]),
            ("updated_at:asc", ["New", "Mid", "Old"]),
            ("updated_at:desc", ["Old", "Mid", "New"]),
        ],
    )
    def test_route_sorts_by_date_columns(
        self, client: TestClient, stored: list[dict[str, Any]], sort: str, expected: list[str]
    ) -> None:
        stored.extend(_DATED)
        assert [r["name"] for r in regression_service.list_regressions()["regressions"]] == [
            "Mid",
            "Old",
            "New",
        ]

        assert _names(client, sort) == expected
