"""A Kubernetes read Block whose field is empty on purpose saves and passes the run gate."""

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.save_body_support import block, make_test, started_app

SESSION = "'kubeconfig-placeholder'"

NEGATIVES = [
    pytest.param(
        "k8s-get",
        {"session": SESSION, "resource_type": "default", "kind": "Pod", "search_by": "list"},
        id="a Get in List mode with no name",
    ),
    pytest.param(
        "k8s-get",
        {
            "session": SESSION,
            "resource_type": "custom",
            "kind_custom": "WaveWidget",
            "search_by": "list",
        },
        id="a Get in Custom resource mode with no kind",
    ),
    pytest.param(
        "k8s-get",
        {"session": SESSION, "resource_type": "default", "kind": "Pod", "search_by": "list"},
        id="a Get in Default resource mode with no kind_custom",
    ),
    pytest.param(
        "k8s-events",
        {"session": SESSION, "scope_to_object": False},
        id="an Events read with scoping off and no object rows",
    ),
    pytest.param(
        "k8s-events",
        {
            "session": SESSION,
            "scope_to_object": True,
            "object_type": "default",
            "object_kind": "Pod",
            "object_name": "wave-pod-labeled",
        },
        id="an Events read scoped through the Kind picker with no object_kind_custom",
    ),
    pytest.param(
        "k8s-top",
        {"session": SESSION, "scope": "pod"},
        id="a Top read with Select by left at its default and no name",
    ),
    pytest.param(
        "k8s-get",
        {"session": SESSION, "resource_type": "default", "search_by": "list"},
        id="a Get in Default resource mode with no kind takes the default Pod",
    ),
    pytest.param(
        "k8s-events",
        {
            "session": SESSION,
            "scope_to_object": True,
            "object_type": "default",
            "object_name": "wave-pod-labeled",
        },
        id="an Events read scoped with no object_kind takes the default Pod",
    ),
]


@pytest.fixture
def client() -> Iterator[TestClient]:
    with started_app() as started:
        yield started


class TestAnEmptyFieldThatIsNotRequiredHere:
    @pytest.mark.parametrize(("element_type", "values"), NEGATIVES)
    def test_it_saves_and_passes_the_run_gate(
        self, client: TestClient, element_type: str, values: dict[str, Any]
    ) -> None:
        node = block(
            "refused-neg",
            element_type,
            values,
            node_type="plugin",
            category="kubernetes",
            expressionFields=["session"],
        )
        created = client.post("/tests", json=make_test("V-K8S-CONFIG-REFUSED negative", [node]))
        assert created.status_code == 201, created.text

        response = client.post(f"/tests/{created.json()['data']['id']}/validate?context=run")

        assert response.status_code == 200, response.text
        assert response.json()["data"]["errors"] == []
        warnings = response.json()["data"]["warnings"]
        assert [w for w in warnings if str(w["message"]).startswith("Required parameter")] == []
