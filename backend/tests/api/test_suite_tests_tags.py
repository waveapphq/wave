"""A Suite's Test rows carry each Test's tags (REQ-5.2.1.36)."""

from fastapi.testclient import TestClient

from wavecore.api.services.suites import service as suite_service
from wavecore.api.services.tests import service as test_service


def _client() -> TestClient:
    from wavecore.api.app import app

    return TestClient(app)


class TestSuiteTestRowTags:
    """Each row's tags are the Test's metadata tags."""

    def test_rows_carry_the_metadata_tags(self) -> None:
        tagged = test_service.create_test(
            {"name": "Tagged", "metadata": {"tags": ["smoke", "api"]}}
        )
        plain = test_service.create_test({"name": "Plain"})
        suite = suite_service.create_suite({"name": "Tags", "tests": [tagged["id"], plain["id"]]})
        assert test_service.get_test(tagged["id"])["metadata"]["tags"] == ["smoke", "api"]

        rows = {row["id"]: row for row in suite_service.get_suite_tests(suite["id"]) or []}

        assert rows[tagged["id"]]["tags"] == ["smoke", "api"]
        assert rows[plain["id"]]["tags"] == []

    def test_the_endpoint_serves_the_metadata_tags(self) -> None:
        tagged = test_service.create_test({"name": "Served", "metadata": {"tags": ["nightly"]}})
        suite = suite_service.create_suite({"name": "Served Tags", "tests": [tagged["id"]]})

        response = _client().get(f"/suites/{suite['id']}/tests")

        assert response.status_code == 200
        assert [row["tags"] for row in response.json()["data"]] == [["nightly"]]
