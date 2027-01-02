"""The save refuses table Blocks whose filters or expressions break their rules (CSV-12)."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from tests.api.save_body_support import (
    block,
    log_block,
    make_test,
    refused_findings,
    started_app,
    stored_names,
)


@pytest.fixture
def client() -> Iterator[TestClient]:
    with started_app() as started:
        yield started


def csv_parse(node_id: str, content: str, table: str, **values: object) -> dict[str, object]:
    node = block(
        node_id,
        "csv-parser",
        {"operation": "parse", "csv_content": content, **values},
        label="CSV Parser",
        node_type="plugin",
    )
    node["data"]["config"]["outputBindings"] = {"table": table}
    return node


TABLE = {"value": [], "type": "table", "scope": "test"}


class TestTableBlockSaveRefusals:
    def test_an_unknown_filter_operator_is_refused(self, client: TestClient) -> None:
        condition = {
            "id": "t9-filter-1-cond-1",
            "type": "literal",
            "variable": "_cell",
            "value_type": "integer",
            "operator": "bogus",
            "reference_value": "1",
            "reference_is_expression": False,
        }
        node = csv_parse(
            "t9",
            "name,score\nAlice,80\n",
            "t9",
            filters=[
                {
                    "id": "t9-filter-1",
                    "column": {"mode": "name", "value": "score"},
                    "asType": "integer",
                    "conditions": [condition],
                }
            ],
        )
        body = make_test("CSV Transform Unknown Op", [node], {"t9": TABLE})

        response = client.post("/tests", json=body)

        assert response.status_code == 422, response.text
        assert sorted(refused_findings(response)) == [
            ("INVALID_CONDITION", "Unknown filter operator: 'bogus'")
        ]
        assert body["name"] not in stored_names(client, "/tests")

    def test_a_field_expression_that_restructures_a_table_is_refused(
        self, client: TestClient
    ) -> None:
        nodes = [
            csv_parse("parse-orders", "sku,qty\nA-1,3\nB-2,7\n", "orders"),
            log_block("log-mutate", "'guard-' + str(orders.add_col(['x', 'y'], 'flag', 'string'))"),
        ]
        edges = [{"id": "e2", "source": "parse-orders", "target": "log-mutate"}]
        body = make_test("Table Expression Guards mutator", nodes, {"orders": TABLE}, edges)

        response = client.post("/tests", json=body)

        assert response.status_code == 422, response.text
        hits = [m for c, m in refused_findings(response) if c == "EXPRESSION_CHANGES_DATA"]
        assert hits, response.text
        assert "The add_col method changes data." in hits[0]
        assert "add a Variable Setter Block" in hits[0]

    def test_a_genuinely_undeclared_name_is_still_reported(self, client: TestClient) -> None:
        node = log_block("log-undeclared", "'guard-undeclared=' + str(nowhere_var)")
        body = make_test("Table Expression Guards undeclared", [node])

        response = client.post("/tests", json=body)

        assert response.status_code == 422, response.text
        assert (
            "UNDECLARED_VARIABLE",
            "Variable 'nowhere_var' is used in 1 block(s) but not declared in variable manager",
        ) in refused_findings(response)
