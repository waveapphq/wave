"""Save refuses an HTTP or Kubernetes Block setting it cannot take (HTTP-13, K8SREAD-8)."""

import re
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.save_body_support import block, make_test, started_app, stored_names

A128 = "ECDHE-RSA-AES128-GCM-SHA256"
A256 = "ECDHE-RSA-AES256-GCM-SHA384"


def http_block(node_id: str, prefix: str, **values: Any) -> dict[str, Any]:
    node = block(
        node_id,
        "http-client",
        {
            "url": "https://127.0.0.1:9454/",
            "method": "GET",
            "timeout": 30,
            "retry_count": 0,
            "retry_delay": 1,
            "retry_backoff_factor": 2,
            "retryable_status_codes": ["502", "503", "504"],
            "verify_ssl": False,
            "allow_redirects": True,
            "max_redirects": 10,
            **values,
        },
        label="HTTP",
        node_type="plugin",
    )
    node["data"]["config"]["outputBindings"] = {
        "status_code": f"{prefix}_status",
        "body": f"{prefix}_body",
    }
    return node


def bound(prefix: str) -> dict[str, Any]:
    return {
        f"{prefix}_status": {"value": 0, "type": "integer", "scope": "test"},
        f"{prefix}_body": {"value": "", "type": "string", "scope": "test"},
    }


def details(response: Any) -> list[dict[str, Any]]:
    return list(response.json()["error"]["details"])


@pytest.fixture
def client() -> Iterator[TestClient]:
    with started_app() as started:
        yield started


class TestBlockSettingSaveRefusals:
    def test_a_typed_cipher_suite_the_tls_versions_cannot_offer_is_refused(
        self, client: TestClient
    ) -> None:
        node = http_block(
            "http-c5",
            "c5",
            url="https://127.0.0.1:9457/",
            tls_min_version="1.2",
            tls_max_version="1.2",
            cipher_suites=[A128, "TLS_AES_256_GCM_SHA384", A256],
        )
        body = make_test("zz-tls-cipher-refused", [node], bound("c5"))
        body["workflow"]["edges"] = []

        response = client.post("/tests", json=body)

        assert response.status_code == 422, response.text
        assert [(d["code"], d["message"], d["node_id"]) for d in details(response)] == [
            (
                "TLS_CIPHER_OUT_OF_RANGE",
                'Cipher suite "TLS_AES_256_GCM_SHA384" is not available in TLS 1.2 to 1.2',
                "http-c5",
            )
        ]
        assert body["name"] not in stored_names(client, "/tests")

    def test_a_stored_http2_key_is_refused(self, client: TestClient) -> None:
        body = make_test(
            "zz-tls-http2-refused", [http_block("http-h2", "h2", http2=True)], bound("h2")
        )
        body["workflow"]["edges"] = []

        response = client.post("/tests", json=body)

        assert response.status_code == 422, response.text
        assert [(d["code"], d["message"], d["node_id"]) for d in details(response)] == [
            ("UNKNOWN_SETTING", "Block 'http-client' has no setting 'http2'", "http-h2")
        ]
        assert body["name"] not in stored_names(client, "/tests")

    def test_an_all_namespaces_value_on_a_logs_block_is_refused(self, client: TestClient) -> None:
        node = block(
            "l29",
            "k8s-logs",
            {
                "session": "'kubeconfig-placeholder'",
                "pod": "wave-multi",
                "container": "app",
                "all_namespaces": True,
            },
            node_type="plugin",
            category="kubernetes",
            expressionFields=["session"],
        )

        response = client.post("/tests", json=make_test("zz-logs-l29", [node]))

        assert response.status_code == 422, response.text
        found = details(response)
        assert [(d["code"], d["node_id"], d["message"]) for d in found] == [
            ("UNKNOWN_SETTING", "l29", "Block 'k8s-logs' has no setting 'all_namespaces'")
        ]
        assert re.match(r"^Valid settings: ", found[0]["fix_action"])
        assert "all_namespaces" not in found[0]["fix_action"]
