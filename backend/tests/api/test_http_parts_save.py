"""A Test save refuses an HTTP Block with a bad multipart part (REQ-5.2.7.3)."""

import copy
import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.save_body_support import (
    Json,
    block,
    make_test,
    refused_findings,
    started_app,
)

CODE = "INVALID_MULTIPART_PART"


def http_multipart(parts: list[Any]) -> Json:
    values = {
        "url": "http://shop.local/upload",
        "method": "POST",
        "body_mode": "multipart",
        "parts": parts,
    }
    return block("zz-http", "http-client", values, label="Upload the form", node_type="plugin")


@pytest.fixture
def client() -> Iterator[TestClient]:
    with started_app() as started:
        yield started


class TestTestSaveChecksParts:
    def test_good_parts_save(self, client: TestClient) -> None:
        parts = [
            {"kind": "text", "name": "note", "value": "hello"},
            {"kind": "file", "name": "report", "source": "testdata://part.txt"},
        ]

        response = client.post("/tests", json=make_test("zz-parts-ok", [http_multipart(parts)]))

        assert response.status_code == 201, response.text

    @pytest.mark.parametrize(
        ("parts", "messages"),
        [
            pytest.param(
                [{"kind": "text", "name": "", "value": "x"}],
                ['Part #0: text parts need "name" and "value"'],
                id="text part with an empty name",
            ),
            pytest.param(
                [{"kind": "file", "name": "report", "source": ""}],
                ['Part #0: file parts need "name" and "source"'],
                id="file part with an empty source",
            ),
            pytest.param(
                [{"field": "report", "file": "testdata://part.txt"}],
                ['Part #0: kind must be "text" or "file"'],
                id="part with no kind",
            ),
            pytest.param(
                [
                    {"kind": "text", "name": "ok", "value": "x"},
                    {"kind": "text", "name": "", "value": "y"},
                    {"kind": "file", "name": "report"},
                ],
                [
                    'Part #1: text parts need "name" and "value"',
                    'Part #2: file parts need "name" and "source"',
                ],
                id="one finding per bad part counted from 0",
            ),
        ],
    )
    def test_a_bad_part_refuses_the_save(
        self, client: TestClient, parts: list[Any], messages: list[str]
    ) -> None:
        response = client.post("/tests", json=make_test("zz-parts-bad", [http_multipart(parts)]))

        assert response.status_code == 422, response.text
        assert [m for c, m in refused_findings(response) if c == CODE] == messages


class TestAStoredTestWithABadPartRuns:
    BAD = 'Part #0: text parts need "name" and "value"'
    PLACE = "nodes[0].data.config.values.parts[0]"

    def _stored_bad_part_test(self) -> Json:
        from wavecore.api.services.tests import service as test_service

        test = make_test(
            "zz-parts-older", [http_multipart([{"kind": "text", "name": "", "value": "x"}])]
        )
        test["id"] = str(uuid.uuid4())
        test_service._save_test(copy.deepcopy(test))
        return test

    def _placed(self, entries: Any) -> list[tuple[str, str, str]]:
        return [
            (str(e.get("path")), str(e.get("code")), str(e.get("message")))
            for e in entries or []
            if e.get("code") == CODE
        ]

    def test_the_run_check_warns_so_the_run_starts(self, client: TestClient) -> None:
        test = self._stored_bad_part_test()
        loaded = client.get(f"/tests/{test['id']}")
        assert loaded.status_code == 200, loaded.text
        assert loaded.json()["data"]["workflow"]["nodes"][0]["data"]["config"]["values"][
            "parts"
        ] == [{"kind": "text", "name": "", "value": "x"}]

        response = client.post(f"/tests/{test['id']}/validate?context=run")

        assert response.status_code == 200, response.text
        result = response.json()["data"]
        assert self._placed(result["errors"]) == []
        assert self._placed(result["warnings"]) == [(self.PLACE, CODE, self.BAD)]

    def test_load_and_save_still_give_the_error(self, client: TestClient) -> None:
        from wavecore.api.services.tests import service as test_service

        test = self._stored_bad_part_test()

        response = client.post(f"/tests/{test['id']}/validate?context=load")

        assert response.status_code == 422, response.text
        loaded = response.json()["error"]["details"][0]
        assert self._placed(loaded["errors"]) == [(self.PLACE, CODE, self.BAD)]
        assert self._placed(loaded["warnings"]) == []
        saved = test_service._validate_test_data(copy.deepcopy(test), context="save")
        assert self._placed(saved["errors"]) == [(self.PLACE, CODE, self.BAD)]
