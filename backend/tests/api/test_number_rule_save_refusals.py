"""Saves refuse stored numbers that break the one number rule (REQ-3.1.3.14, CSV-12)."""

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.save_body_support import (
    Finding,
    Json,
    block,
    function_body,
    local_function_block,
    make_test,
    refused_findings,
    started_app,
    stored_names,
)

VARIABLES = {
    "n": {"value": 5, "type": "integer", "scope": "test"},
    "f": {"value": "0.0000001", "type": "float", "scope": "test"},
    "s": {"value": "1e5", "type": "string", "scope": "test"},
    "i": {"value": 0, "type": "integer", "scope": "test"},
}


def row(variable: str, value_type: str, operator: str, reference: Any) -> Json:
    return {
        "id": f"cond-{variable}",
        "type": "literal",
        "variable": variable,
        "value_type": value_type,
        "operator": operator,
        "reference_value": reference,
        "reference_is_expression": False,
    }


def assert_block(n: str = "5", f: Any = 1e-07) -> Json:
    rows = [
        row("n", "integer", "equals", n),
        {"type": "operator", "value": "and"},
        row("f", "float", "equals", f),
        {"type": "operator", "value": "and"},
        row("s", "string", "equals", "1e5"),
    ]
    return block("assert", "assert", {"assertions": rows, "mode": "single"})


def if_else_block(reference: str) -> Json:
    branches = [
        {
            "type": "if",
            "id": "branch_big",
            "label": "big",
            "conditions": [row("n", "integer", "greater_than", reference)],
        },
        {"type": "else", "id": "branch_small", "label": "small"},
    ]
    return block("if-else", "if-else", {"branches": branches})


def switch_block(reference: str) -> Json:
    branches = [
        {
            "id": "branch_0",
            "type": "case",
            "label": "five",
            "break": True,
            "conditions": [row("n", "integer", "equals", reference)],
        }
    ]
    return block("switch", "switch-case", {"branches": branches})


def while_block(reference: str) -> Json:
    values = {"mode": "while-do", "conditions": [row("i", "integer", "less_than", reference)]}
    return block("while", "while", values)


def wait_block(reference: str) -> Json:
    values = {
        "conditions": [row("n", "integer", "equals", reference)],
        "timeout": 5000,
        "check_interval": 100,
        "message": "n never reached 5",
        "mode": "retry",
        "fail_current_scope": False,
    }
    return block("wait", "wait-until", values)


def csv_block(
    integer_reference: str = "1",
    float_reference: str = "2.0",
    sort_index: str = "1",
    filter_column: Json | None = None,
) -> Json:
    values = {
        "operation": "parse",
        "csv_content": "id,ratio\n1,0.5\n2,1.5\n3,1.9\n4,2.5\n",
        "filters": [
            {
                "id": "filter-id",
                "column": filter_column or {"mode": "name", "value": "id"},
                "asType": "integer",
                "conditions": [row("_cell", "integer", "greater_than", integer_reference)],
            },
            {
                "id": "filter-ratio",
                "column": {"mode": "name", "value": "ratio"},
                "asType": "float",
                "conditions": [row("_cell", "float", "less_than", float_reference)],
            },
        ],
        "sorts": [
            {
                "id": "sort-ratio",
                "column": {"mode": "index", "value": sort_index},
                "direction": "desc",
            }
        ],
    }
    return block("csv", "csv-parser", values, node_type="plugin")


def not_integer(subject: str) -> str:
    return f"The value compared with {subject} is not a valid integer"


def not_float(subject: str) -> str:
    return f"The value compared with {subject} is not a valid float"


STORED_VALUES = [
    pytest.param(assert_block(n="1e5"), "INVALID_COMPARE_VALUE", not_integer("'n'"), id="Assert n"),
    pytest.param(assert_block(f="1e5"), "INVALID_COMPARE_VALUE", not_float("'f'"), id="Assert f"),
    pytest.param(if_else_block("1,000"), "INVALID_COMPARE_VALUE", not_integer("'n'"), id="If/Else"),
    pytest.param(switch_block("abc"), "INVALID_COMPARE_VALUE", not_integer("'n'"), id="Switch"),
    pytest.param(while_block("1e5"), "INVALID_COMPARE_VALUE", not_integer("'i'"), id="While"),
    pytest.param(wait_block("1e5"), "INVALID_COMPARE_VALUE", not_integer("'n'"), id="Wait Until"),
    pytest.param(
        csv_block(integer_reference="1e5"),
        "INVALID_COMPARE_VALUE",
        not_integer("the cell"),
        id="As Integer filter",
    ),
    pytest.param(
        csv_block(float_reference="1,000"),
        "INVALID_COMPARE_VALUE",
        not_float("the cell"),
        id="As Float filter",
    ),
    pytest.param(
        csv_block(sort_index="abc"),
        "INVALID_COLUMN_INDEX",
        "Column index 'abc' is not a valid integer",
        id="sort on index abc",
    ),
    pytest.param(
        csv_block(filter_column={"mode": "index", "value": "x1"}),
        "INVALID_COLUMN_INDEX",
        "Column index 'x1' is not a valid integer",
        id="filter on index x1",
    ),
]

DECLARATIONS = [
    pytest.param(
        {"inputs": [{"name": "n", "type": "integer", "required": False, "default": "1e3"}]},
        ("INVALID_VARIABLE_VALUE", "Default for input 'n' is not a valid integer"),
        id="an input default of 1e3",
    ),
    pytest.param(
        {"outputs": [{"name": "total", "type": "float", "default": "NaN"}]},
        ("INVALID_VARIABLE_VALUE", "Default for output 'total' is not a valid float"),
        id="an output default of NaN",
    ),
    pytest.param(
        {"variables": [{"name": "big", "type": "integer", "value": "12345678901234567890"}]},
        (
            "INVALID_VARIABLE_VALUE",
            "Value for local variable 'big' allows at most 19 digits, got 20",
        ),
        id="a 20-digit local value",
    ),
]


@pytest.fixture
def client() -> Iterator[TestClient]:
    with started_app() as started:
        yield started


def holder_test(declarations: Json) -> Json:
    """A Test holding one Local Function with these declarations."""
    return make_test("zz-number-holder", [local_function_block("local", "Holder", **declarations)])


class TestStoredCompareValues:
    """A stored compare-to value or column index that breaks the rule is refused at Save by name."""

    @pytest.mark.parametrize(("node", "code", "message"), STORED_VALUES)
    def test_the_save_names_it(
        self, client: TestClient, node: Json, code: str, message: str
    ) -> None:
        body = make_test("zz-number-conditions-refused", [node], VARIABLES)

        response = client.post("/tests", json=body)

        assert response.status_code == 422, response.text
        assert [m for c, m in refused_findings(response) if c == code] == [message]
        assert body["name"] not in stored_names(client, "/tests")


class TestDeclarationSaves:
    """Function and Test saves refuse declarations that break the number rule."""

    @pytest.mark.parametrize("text", ["NaN", "sNaN", "Infinity"])
    def test_a_float_enum_value_that_is_no_number_is_refused(
        self, client: TestClient, text: str
    ) -> None:
        body = function_body(
            "zz-number-enum",
            inputs=[
                {
                    "name": "ratio",
                    "type": "float",
                    "required": True,
                    "enumValues": ["1.5", text],
                    "default": "1.5",
                }
            ],
        )

        response = client.post("/functions", json=body)

        assert response.status_code == 422, response.text
        assert refused_findings(response) == [
            (
                "ENUM_VALUE_TYPE",
                f"Allowed value '{text}' of enum input 'ratio' is not a valid float",
            )
        ]

    def test_an_enum_default_of_infinity_is_refused(self, client: TestClient) -> None:
        body = function_body(
            "zz-number-enum",
            inputs=[
                {
                    "name": "ratio",
                    "type": "float",
                    "required": True,
                    "enumValues": ["1.5"],
                    "default": "Infinity",
                }
            ],
        )

        response = client.post("/functions", json=body)

        assert response.status_code == 422, response.text
        assert refused_findings(response) == [
            (
                "ENUM_DEFAULT_NOT_ALLOWED",
                "Default 'Infinity' of enum input 'ratio' is not one of its allowed values",
            )
        ]

    @pytest.mark.parametrize(("declarations", "finding"), DECLARATIONS)
    def test_the_function_save_refuses_it(
        self, client: TestClient, declarations: Json, finding: Finding
    ) -> None:
        body = function_body("zz-number-decl", **declarations)

        response = client.post("/functions", json=body)

        assert response.status_code == 422, response.text
        assert refused_findings(response) == [finding]
        assert body["name"] not in stored_names(client, "/functions")

    @pytest.mark.parametrize(("declarations", "finding"), DECLARATIONS)
    def test_the_test_save_refuses_it(
        self, client: TestClient, declarations: Json, finding: Finding
    ) -> None:
        body = holder_test(declarations)

        response = client.post("/tests", json=body)

        assert response.status_code == 422, response.text
        assert refused_findings(response) == [finding]
        assert body["name"] not in stored_names(client, "/tests")
