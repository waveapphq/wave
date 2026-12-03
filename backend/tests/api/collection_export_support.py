"""The export and the import check of stored suites and regressions, end to end (REQ-5.2.4.9)."""

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient

SECRET_VALUE = "secret-key-123"


class ExportThroughTheStore:
    """Checks shared by suites and regressions; a subclass names its part."""

    part = ""
    title = ""
    members = ""
    unresolvable = ""

    @pytest.fixture
    def client(self) -> TestClient:
        from wavecore.api.app import app

        return TestClient(app)

    def _created(
        self, client: TestClient, name: str, variables: dict[str, Any] | None = None
    ) -> str:
        response = client.post(
            f"/{self.part}",
            json={"name": name, "description": f"Test: {name}", "tags": ["export-test"]},
        )
        assert response.status_code == 201, response.text
        item_id = str(response.json()["data"]["id"])
        if variables:
            updated = client.put(f"/{self.part}/{item_id}", json={"variables": variables})
            assert updated.status_code == 200, updated.text
        return item_id

    def _exported(self, client: TestClient, fmt: str, secrets: str) -> Any:
        item_id = self._created(
            client,
            f"Export Test {self.title}",
            {
                "api_key": {"type": "string", "value": SECRET_VALUE, "secret": True},
                "host": {"type": "string", "value": "example.com", "secret": False},
            },
        )
        response = client.get(f"/{self.part}/{item_id}/export?format={fmt}&secrets={secrets}")
        assert response.status_code == 200, response.text
        return response

    def _validated(self, client: TestClient, content: str) -> dict[str, Any]:
        response = client.post(
            f"/{self.part}/import/validate",
            files={"file": ("item.yaml", content.encode(), "application/x-yaml")},
        )
        assert response.status_code == 200, response.text
        return dict(response.json()["data"][self.part][0])

    def test_a_yaml_export_holds_the_name(self, client: TestClient) -> None:
        response = self._exported(client, "yaml", "encrypted")

        assert "yaml" in response.headers["content-type"]
        assert f"Export Test {self.title}" in response.text

    def test_a_json_export_reads_back_with_the_name(self, client: TestClient) -> None:
        response = self._exported(client, "json", "encrypted")

        assert json.loads(response.text)["name"] == f"Export Test {self.title}"

    def test_a_masked_export_masks_the_secret_variable(self, client: TestClient) -> None:
        variables = json.loads(self._exported(client, "json", "mask").text)["variables"]

        assert variables["api_key"]["value"] == "********"
        assert variables["api_key"]["masked"] is True
        assert variables["host"]["value"] == "example.com"

    def test_an_encrypted_export_keeps_the_secret_sealed(self, client: TestClient) -> None:
        variables = json.loads(self._exported(client, "json", "encrypted").text)["variables"]

        assert variables["api_key"]["value"].startswith("wave:enc:v1:")
        assert variables["api_key"]["value"] != SECRET_VALUE
        assert "masked" not in variables["api_key"]
        assert variables["host"]["value"] == "example.com"

    def test_a_plaintext_export_writes_the_secret_in_clear_text(self, client: TestClient) -> None:
        variables = json.loads(self._exported(client, "json", "plaintext").text)["variables"]

        assert variables["api_key"]["value"] == SECRET_VALUE
        assert "masked" not in variables["api_key"]
        assert variables["host"]["value"] == "example.com"

    def test_a_bulk_export_of_two_is_a_zip(self, client: TestClient) -> None:
        ids = [
            self._created(client, f"Bulk {self.title} A"),
            self._created(client, f"Bulk {self.title} B"),
        ]

        response = client.post(
            f"/{self.part}/export",
            json={f"{self.part[:-1]}_ids": ids, "format": "yaml", "secrets": "encrypted"},
        )

        assert response.status_code == 200, response.text
        assert "zip" in response.headers["content-type"]
        assert f"{self.part}-export.zip" in response.headers["content-disposition"]
        assert response.content[:2] == b"PK"

    def test_a_member_that_is_not_here_is_fixable(self, client: TestClient) -> None:
        item = self._validated(
            client,
            f'name: "Ref {self.title}"\ndescription: "Imported"\nversion: "1.0.0"\n'
            f'{self.members}:\n  - "nonexistent-id-abc123"\nvariables: {{}}\ntags: []\n',
        )

        assert item["status"] == "fixable"
        assert item["fixable_errors"][0]["code"] == self.unresolvable

    def test_a_masked_secret_variable_is_a_warning(self, client: TestClient) -> None:
        item = self._validated(
            client,
            f'name: "Masked Var {self.title}"\ndescription: "Imported"\nversion: "1.0.0"\n'
            f'{self.members}: []\nvariables:\n  "token":\n    type: "string"\n'
            '    value: "********"\n    secret: true\ntags: []\n',
        )

        assert item["warnings"][0]["code"] == "MASKED_SECRET"

    def test_a_missing_name_is_fatal(self, client: TestClient) -> None:
        item = self._validated(client, f'description: "No name"\n{self.members}: []\n')

        assert item["status"] == "fatal"
        assert item["fatal_errors"][0]["code"] == "MISSING_NAME"
