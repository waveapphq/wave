"""A secret output default leaves WAVE masked, sealed or plain as the secrets mode says."""

import io
import json
import uuid
import zipfile
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.save_body_support import Json, local_function_block, start_edge, started_app

SECRET_MASK = "********"
FN_NODE = "fn-1"
MODES = ["mask", "encrypted", "plaintext"]


def declared_fields(document: Any, name: str, key: str) -> list[Any]:
    """Every `key` of a record named `name`, anywhere in the document."""
    found: list[Any] = []

    def walk(node: Any) -> None:
        if isinstance(node, list):
            for item in node:
                walk(item)
        elif isinstance(node, dict):
            if node.get("name") == name and key in node:
                found.append(node[key])
            for value in node.values():
                walk(value)

    walk(document)
    return found


def expect_secret_under_mode(values: list[Any], mode: str, plain: str) -> None:
    assert values, "the document carries the secret"
    for value in values:
        if mode == "mask":
            assert value == SECRET_MASK
        elif mode == "encrypted":
            assert str(value).startswith("wave:enc:v1:"), value
        else:
            assert value == plain


class Seeded:
    def __init__(self, client: TestClient, variant: str, canary: str) -> None:
        tag = uuid.uuid4().hex[:8]
        output = {"name": "out_tok", "type": "string", "secret": True, "default": canary}
        self.function_id = ""
        self.function_name = ""
        if variant == "Local":
            node = local_function_block(FN_NODE, "Function_1", outputs=[output])
        else:
            self.function_name = f"zz-sec-out-{tag}"
            published = client.post(
                "/functions",
                json={
                    "name": self.function_name,
                    "description": "secret output",
                    "tags": [],
                    "inputs": [],
                    "outputs": [output],
                    "dependencies": {"functions": [], "plugins": []},
                    "workflow": {"nodes": [], "edges": []},
                    "version": "1.0.0",
                    "changelog": "Initial release",
                    "details": "",
                },
            )
            assert published.status_code == 201, published.text
            self.function_id = published.json()["data"]["id"]
            node = {
                "id": FN_NODE,
                "type": "workflowNode",
                "position": {"x": 300, "y": 200},
                "data": {
                    "label": self.function_name,
                    "elementType": "function",
                    "nodeType": "function",
                    "functionLifecycle": "shared",
                    "functionId": self.function_id,
                    "functionVersion": "1.0.0",
                    "originalLibraryName": self.function_name,
                    "category": "function",
                    "version": "1.0.0",
                    "expressionFields": [],
                    "templateFields": [],
                    "config": {"values": {}, "outputBindings": {}, "profileBindings": []},
                },
            }
        self.test_name = f"zz-fn-secret-output-{variant.lower()}-{tag}"
        created = client.post(
            "/tests",
            json={
                "name": self.test_name,
                "version": "1.0.0",
                "workflow": {"nodes": [node], "edges": [start_edge(FN_NODE)]},
                "variables": {},
                "metadata": {},
            },
        )
        assert created.status_code == 201, created.text
        self.test_id = created.json()["data"]["id"]


@pytest.fixture
def client() -> Iterator[TestClient]:
    with started_app() as started:
        yield started


@pytest.mark.parametrize("variant", ["Local", "Library"])
class TestSecretOutputDefault:
    @pytest.mark.parametrize("mode", MODES)
    def test_an_export_carries_it_masked_sealed_or_plain(
        self, client: TestClient, variant: str, mode: str
    ) -> None:
        canary = f"outdef-export-{uuid.uuid4()}"
        seeded = Seeded(client, variant, canary)

        if variant == "Local":
            response = client.post(
                "/tests/export",
                json={"test_ids": [seeded.test_id], "format": "json", "secrets": mode},
            )
        else:
            response = client.get(
                f"/functions/{seeded.function_id}/export?format=json&secrets={mode}"
            )

        assert response.status_code == 200, response.text
        expect_secret_under_mode(
            declared_fields(json.loads(response.text), "out_tok", "default"), mode, canary
        )
        assert (mode != "plaintext" and canary in response.text) is False

    @pytest.mark.parametrize("mode", ["mask", "encrypted"])
    def test_a_backup_keeps_it_masked_or_sealed(
        self, client: TestClient, variant: str, mode: str
    ) -> None:
        canary = f"outdef-backup-{uuid.uuid4()}"
        seeded = Seeded(client, variant, canary)
        entity = "tests" if variant == "Local" else "functions"
        member = (
            f"tests/{seeded.test_name}.json"
            if variant == "Local"
            else f"functions/{seeded.function_name}.json"
        )

        response = client.post(
            "/api/backup/create",
            json={
                "entity_types": [entity],
                "format": "json",
                "compression_method": "stored",
                "secrets": mode,
            },
        )

        assert response.status_code == 200, response.text
        assert canary.encode() not in response.content
        archive = zipfile.ZipFile(io.BytesIO(response.content))
        assert member in archive.namelist()
        document: Json = json.loads(archive.read(member).decode("utf-8"))
        expect_secret_under_mode(declared_fields(document, "out_tok", "default"), mode, canary)
