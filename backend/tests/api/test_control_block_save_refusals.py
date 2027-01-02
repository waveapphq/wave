"""Saves refuse broken control Blocks with the run's own texts (REQ-3.5.0.3, REQ-3.5.1.5)."""

import json
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.save_body_support import (
    Finding,
    Json,
    block,
    findings,
    function_body,
    log_block,
    make_test,
    refused_findings,
    started_app,
    stored_names,
)

CHECK = "Check status"
READ_ONLY = (
    "The append method changes data. An expression can only read data, not change it. "
    "To change a variable, add a Variable Setter Block."
)
COMPARE_FIELD = "branches.0.conditions.0.reference_value"
GHOST: Finding = (
    "UNDECLARED_VARIABLE",
    "Variable 'ghost' is used in 1 block(s) but not declared in variable manager",
)
COUNT = {"count": {"type": "integer", "value": 0, "scope": "test"}}
STATUS = {
    "status": {"type": "string", "value": "ready", "scope": "test"},
    "errors": {"type": "array", "value": [], "scope": "test", "elementTypes": []},
}


def control(element_type: str, values: Json, node_type: str = "control", **data: Any) -> Json:
    return block("ctl", element_type, values, label=CHECK, node_type=node_type, **data)


def literal(
    variable: str, value_type: str, operator: str, reference: Any = None, **flags: Any
) -> Json:
    item: Json = {
        "id": "c1",
        "type": "literal",
        "variable": variable,
        "value_type": value_type,
        "operator": operator,
        **flags,
    }
    if reference is not None:
        item["reference_value"] = reference
    return item


def if_else(conditions: list[Json]) -> Json:
    return control(
        "if-else",
        {
            "branches": [
                {"id": "b-if", "type": "if", "label": "", "conditions": conditions},
                {"id": "b-else", "type": "else", "label": ""},
            ]
        },
    )


def lanes(*limits: int | None) -> list[Json]:
    made = []
    for index, limit in enumerate(limits):
        lane: Json = {"id": f"lane-{index + 1}", "name": f"Lane {index + 1}"}
        if limit is not None:
            lane["time_limit"] = limit
        made.append(lane)
    return made


def setter(rows: Json, **data: Any) -> Json:
    return control("variable-setter", {"variables": rows}, **data)


def csv_parser(conditions: list[Json]) -> Json:
    return control(
        "csv-parser",
        {
            "operation": "parse",
            "csv_content": "amount\n1\n",
            "filters": [
                {
                    "id": "flt-1",
                    "column": {"mode": "name", "value": "amount"},
                    "asType": "integer",
                    "conditions": conditions,
                }
            ],
        },
        node_type="plugin",
    )


def both_marks(node: Json, place: str) -> Json:
    data = {**node["data"], "expressionFields": [place], "templateFields": [place]}
    return {**node, "data": data}


def with_id(node: Json, node_id: str) -> Json:
    return {**node, "id": node_id}


def both_marks_finding(place: str, block_type: str) -> Finding:
    return (
        "INVALID_SETTING_VALUE",
        f"Setting '{place}' of block '{block_type}' cannot be both an expression and a template",
    )


def required_parts(entries: list[Json]) -> list[Finding]:
    return sorted(f for f in findings(entries) if f[0].startswith("REQUIRED_PARAM_"))


REFUSED_SAVES = [
    pytest.param(
        make_test("zz-ctrl-1", [if_else([])]),
        [("REQUIRED_PARAM_EMPTY", "if branch must have conditions")],
        id="an if with no condition",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-2",
            [
                control(
                    "switch-case",
                    {
                        "branches": [
                            {"id": "b-default", "type": "default", "label": "", "conditions": []}
                        ]
                    },
                )
            ],
        ),
        [("INVALID_CONTROL_STRUCTURE", "at least one case branch is required")],
        id="a Switch with no case",
    ),
    pytest.param(
        make_test("zz-ctrl-2", [control("parallel", {"branches": lanes(None), "join": "all"})]),
        [("INVALID_CONTROL_STRUCTURE", "Parallel requires at least 2 branches")],
        id="a Parallel with one lane",
    ),
    pytest.param(
        make_test("zz-ctrl-2", [control("parallel", {"branches": lanes(5000, 0), "join": "all"})]),
        [("INVALID_SETTING_VALUE", "Parallel branch time limit must be a positive integer")],
        id="a lane limit of 0",
    ),
    pytest.param(
        make_test("zz-ctrl-2", [control("for", {"mode": "count", "count": 3, "step": 0})]),
        [("INVALID_SETTING_VALUE", "step must not be zero")],
        id="a For step of 0",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-2",
            [
                control(
                    "while",
                    {
                        "mode": "while-do",
                        "conditions": [literal("count", "integer", "less_than", "3")],
                        "max_iterations": 0,
                    },
                )
            ],
            COUNT,
        ),
        [
            (
                "SETTING_BELOW_MINIMUM",
                "Setting 'max_iterations' of block 'while' must be at least 1, got 0",
            )
        ],
        id="a While max of 0",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-2",
            [control("parallel", {"branches": lanes(None, None), "join": "all", "time_limit": 0})],
        ),
        [
            (
                "SETTING_BELOW_MINIMUM",
                "Setting 'time_limit' of block 'parallel' must be at least 1, got 0",
            )
        ],
        id="a section limit of 0",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-3",
            [
                if_else(
                    [
                        {
                            "id": "c1",
                            "type": "literal",
                            "value_type": "integer",
                            "operator": "equals",
                            "reference_value": "1",
                        }
                    ]
                )
            ],
        ),
        [
            (
                "REQUIRED_PARAM_MISSING",
                "Required parameter 'branches.0.conditions.0.variable' is missing",
            )
        ],
        id="a condition row with no variable",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-4",
            [
                if_else(
                    [
                        literal(
                            "count", "integer", "equals", "{{ limit }}", reference_is_template=True
                        )
                    ]
                )
            ],
            {**COUNT, "limit": {"type": "integer", "value": 3, "scope": "test"}},
        ),
        [
            (
                "TEMPLATE_NOT_STRING",
                "The value compared with 'count' is integer; a template builds text, "
                "so it needs type string",
            )
        ],
        id="a Template on an integer compare value",
    ),
    pytest.param(
        make_test("zz-ctrl-5", [if_else([literal("ghost", "integer", "equals", "1")])]),
        [GHOST],
        id="an undeclared condition variable",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-5",
            [
                if_else(
                    [
                        literal(
                            "count", "integer", "equals", "ghost + 1", reference_is_expression=True
                        )
                    ]
                )
            ],
            COUNT,
        ),
        [GHOST],
        id="an undeclared name in a compare value expression",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-5", [if_else([{"id": "e1", "type": "expression", "expression": "ghost > 1"}])]
        ),
        [GHOST],
        id="an undeclared name in an expression item",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-5",
            [
                csv_parser(
                    [
                        literal(
                            "_cell",
                            "integer",
                            "greater_than",
                            "ghost",
                            reference_is_expression=True,
                        )
                    ]
                )
            ],
        ),
        [GHOST],
        id="an undeclared name in a filter item",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-5",
            [setter({"out": "ghost + 1"}, expressionFields=["variables.out"])],
            {"out": {"type": "integer", "value": 0, "scope": "test"}},
        ),
        [GHOST],
        id="an undeclared name in a Setter expression row",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-6",
            [
                if_else(
                    [
                        literal(
                            "status",
                            "string",
                            "equals",
                            "errors.append(1)",
                            reference_is_expression=True,
                        )
                    ]
                )
            ],
            STATUS,
        ),
        [("EXPRESSION_CHANGES_DATA", f"{READ_ONLY} Block: {CHECK}. Field: {COMPARE_FIELD}.")],
        id="a compare value expression that changes data",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-7",
            [
                setter(
                    {"limits": {"max": 5}},
                    elementTypes={"variables.limits": {"max": "decimal"}},
                )
            ],
            {"limits": {"type": "map", "value": {}, "scope": "test"}},
        ),
        [
            (
                "INVALID_ELEMENT_TYPES",
                "Invalid element types for setting 'variables.limits' of block 'variable-setter': "
                "unknown element type 'decimal' for key 'max' "
                "(must be one of: array, boolean, float, integer, map, string)",
            )
        ],
        id="an unknown element type in a Setter row record",
    ),
    pytest.param(
        make_test("zz-ctrl-11", [csv_parser([literal("_cell", "integer", "contains", "1")])]),
        [("INVALID_CONDITION", "Unknown filter operator: 'contains'")],
        id="a filter operator its column type does not offer",
    ),
    pytest.param(
        make_test("zz-ctrl-12", [both_marks(log_block("ctl", "'ok'"), "message")]),
        [both_marks_finding("message", "log")],
        id="a Log message marked both expression and Template",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-12",
            [both_marks(setter({"greeting": "'hi'"}), "variables.greeting")],
            {"greeting": {"type": "string", "value": "", "scope": "test"}},
        ),
        [both_marks_finding("variables.greeting", "variable-setter")],
        id="a Setter row marked both expression and Template",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-12",
            [
                both_marks(
                    setter({"hosts": ["'a'"]}, elementTypes={"variables.hosts": ["string"]}),
                    "variables.hosts.0",
                )
            ],
            {"hosts": {"type": "array", "value": [], "scope": "test", "elementTypes": []}},
        ),
        [both_marks_finding("variables.hosts.0", "variable-setter")],
        id="a Setter list entry marked both expression and Template",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-13",
            [
                control(
                    "parallel",
                    {
                        "branches": [
                            {"id": "lane-1", "name": "Lane 1"},
                            {"id": "lane-1", "name": "Lane 2"},
                        ],
                        "join": "all",
                    },
                )
            ],
        ),
        [("INVALID_CONTROL_STRUCTURE", "duplicate branch id: 'lane-1'")],
        id="a Parallel whose two lanes share one id",
    ),
    pytest.param(
        make_test("zz-ctrl-14", [control("break", {"target_loop": "loop-a"})]),
        [("BREAK_OUTSIDE_LOOP", "break/continue is only valid inside a loop body")],
        id="a Break in no loop body",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-14",
            [
                with_id(control("for", {"mode": "count", "count": 2}), "loop-a"),
                with_id(control("continue", {"target_loop": "loop-b"}), "cont"),
                with_id(control("for", {"mode": "count", "count": 2}), "loop-b"),
            ],
            {},
            [
                {"id": "e-body", "source": "loop-a", "target": "cont", "sourceHandle": "body"},
                {"id": "e-then", "source": "loop-a", "target": "loop-b", "sourceHandle": "then"},
            ],
        ),
        [("BREAK_OUTSIDE_LOOP", "break/continue target 'loop-b' is not an enclosing loop")],
        id="a Continue aimed at a loop that does not hold it",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-15",
            [if_else([literal("status", "string", "equals", "ready", shade="blue")])],
            STATUS,
        ),
        [("UNKNOWN_SETTING", "Block 'if-else' has no setting 'branches.0.conditions.0.shade'")],
        id="an unknown key in a condition item",
    ),
    pytest.param(
        make_test(
            "zz-ctrl-15",
            [
                control(
                    "parallel",
                    {
                        "branches": [
                            {"id": "lane-1", "name": "Lane 1"},
                            {"id": "lane-2", "name": "Lane 2", "shade": 1},
                        ],
                        "join": "all",
                    },
                )
            ],
        ),
        [("UNKNOWN_SETTING", "Block 'parallel' has no setting 'branches.1.shade'")],
        id="an unknown key in a lane",
    ),
    pytest.param(
        make_test("zz-ctrl-16", [control("for", {"mode": "count", "count": 3, "step": None})]),
        [("INVALID_SETTING_VALUE", "Setting 'step' of block 'for' cannot be null")],
        id="a For step given null",
    ),
]


@pytest.fixture
def client() -> Iterator[TestClient]:
    with started_app() as started:
        yield started


class TestControlBlockSaveRefusals:
    """POST /tests refuses a broken control Block with exactly its findings and stores nothing."""

    @pytest.mark.parametrize(("body", "expected"), REFUSED_SAVES)
    def test_the_save_is_refused_with_its_findings(
        self, client: TestClient, body: Json, expected: list[Finding]
    ) -> None:
        response = client.post("/tests", json=body)

        assert response.status_code == 422, response.text
        assert sorted(refused_findings(response)) == sorted(expected)
        assert body["name"] not in stored_names(client, "/tests")


class TestAnImportThatChangesData:
    """An exported Test whose compare value expression changes data is blocked at import."""

    def _file(self, client: TestClient) -> tuple[str, tuple[str, bytes, str]]:
        valid = make_test(
            "zz-ctrl-6-import", [if_else([literal("status", "string", "equals", "ready")])], STATUS
        )
        created = client.post("/tests", json=valid)
        assert created.status_code == 201, created.text
        exported = client.get(
            f"/tests/{created.json()['data']['id']}/export?format=json&secrets=mask"
        )
        assert exported.status_code == 200, exported.text
        document = json.loads(exported.text)
        name = f"{valid['name']}-changed"
        document["name"] = name
        node = next(n for n in document["workflow"]["nodes"] if n["id"] == "ctl")
        row = node["data"]["config"]["values"]["branches"][0]["conditions"][0]
        row["reference_value"] = "errors.append(1)"
        row["reference_is_expression"] = True
        return name, ("changing-condition.json", json.dumps(document).encode(), "application/json")

    def test_the_dry_run_blocks_it_with_the_read_only_finding(self, client: TestClient) -> None:
        name, file = self._file(client)

        response = client.post("/tests/import/validate", files={"file": file})

        assert response.status_code == 200, response.text
        answer = response.json()
        assert answer["success"] is True
        results = answer["data"]["tests"]
        assert [(r["name"], r["status"]) for r in results] == [(name, "fatal")]
        assert findings(results[0]["fatal_errors"]) == [
            ("EXPRESSION_CHANGES_DATA", f"{READ_ONLY} Block: {CHECK}. Field: {COMPARE_FIELD}.")
        ]
        assert answer["data"]["total"] == 1
        assert answer["data"]["importable"] == 0
        assert answer["data"]["blocked"] == 1

    def test_the_import_refuses_it_and_stores_nothing(self, client: TestClient) -> None:
        name, file = self._file(client)

        response = client.post(
            "/tests/import", files={"file": file}, data={"conflict_resolutions": "{}"}
        )

        assert response.status_code == 422, response.text
        answer = response.json()
        assert answer["success"] is False
        assert answer["error"]["code"] == "EXPRESSION_CHANGES_DATA"
        assert answer["error"]["message"] == (
            f"Cannot import test '{name}'. {READ_ONLY} Block: {CHECK}. Field: {COMPARE_FIELD}."
        )
        assert name not in stored_names(client, "/tests")


class TestValidateContexts:
    """A check on load lists missing condition parts as warnings; a check on run as errors."""

    UNSAVED: Json = {
        "workflow": {
            "nodes": [
                control(
                    "if-else",
                    {
                        "branches": [
                            {"id": "b-if", "type": "if", "label": "", "conditions": []},
                            {
                                "id": "b-elif",
                                "type": "else_if",
                                "label": "",
                                "conditions": [
                                    {
                                        "id": "c1",
                                        "type": "literal",
                                        "value_type": "integer",
                                        "operator": "equals",
                                        "reference_value": "1",
                                    }
                                ],
                            },
                            {"id": "b-else", "type": "else", "label": ""},
                        ]
                    },
                )
            ],
            "edges": [{"id": "e-start", "source": "start-node", "target": "ctl"}],
        },
        "variables": {},
    }
    EXPECTED = [
        ("REQUIRED_PARAM_EMPTY", "if branch must have conditions"),
        (
            "REQUIRED_PARAM_MISSING",
            "Required parameter 'branches.1.conditions.0.variable' is missing",
        ),
    ]

    def _saved(self, client: TestClient) -> str:
        created = client.post("/tests", json=make_test("zz-ctrl-8", [log_block("log-ok", "'ok'")]))
        assert created.status_code == 201, created.text
        return str(created.json()["data"]["id"])

    def test_on_load_they_are_warnings(self, client: TestClient) -> None:
        test_id = self._saved(client)

        response = client.post(f"/tests/{test_id}/validate?context=load", json=self.UNSAVED)

        assert response.status_code == 200, response.text
        assert response.json()["data"]["errors"] == []
        assert required_parts(response.json()["data"]["warnings"]) == self.EXPECTED

    def test_on_run_they_are_errors(self, client: TestClient) -> None:
        test_id = self._saved(client)

        response = client.post(f"/tests/{test_id}/validate?context=run", json=self.UNSAVED)

        assert response.status_code == 422, response.text
        result = response.json()["error"]["details"][0]
        assert required_parts(result["errors"]) == self.EXPECTED
        assert required_parts(result["warnings"]) == []


class TestAFunctionWithABlankSetterRow:
    """A Function save with a blank expression Setter row is refused."""

    def test_it_is_refused(self, client: TestClient) -> None:
        body = function_body(
            "zz-ctrl-9",
            outputs=[{"name": "out", "type": "string"}],
            workflow={
                "nodes": [setter({"out": ""}, expressionFields=["variables.out"])],
                "edges": [{"id": "e-start", "source": "start-node", "target": "ctl"}],
            },
        )

        response = client.post("/functions", json=body)

        assert response.status_code == 422, response.text
        assert response.json()["error"]["message"] == "Function has 1 validation error(s)"
        assert refused_findings(response) == [
            ("REQUIRED_PARAM_EMPTY", "'out' in 'variables' is required")
        ]
        assert body["name"] not in stored_names(client, "/functions")
