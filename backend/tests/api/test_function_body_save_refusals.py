"""What a Function save refuses on each surface that saves a Function body (REQ-3.1.2.4)."""

import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.api.save_body_support import Json, block, log_block, refused_findings, started_app

LIBRARY = "library save"
LOCAL = "Local body"
DRAFT = "Shared draft"
SURFACES = [LIBRARY, LOCAL, DRAFT]
BLOCK_ID = "fn-saved"
CHANGES_DATA = (
    "The append method changes data. An expression can only read data, not change it. "
    "To change a variable, add a Variable Setter Block. Block: Mutating Log. Field: message."
)
UNKNOWN_NOPE = (
    "Variable 'nope' is not defined in this Function's scope "
    "(inputs, outputs, and local variables)"
)


def chain(nodes: list[Json]) -> list[Json]:
    ids = ["start-node", *[str(node["id"]) for node in nodes]]
    return [
        {"id": f"e-{ids[i]}-{ids[i + 1]}", "source": ids[i], "target": ids[i + 1]}
        for i in range(len(ids) - 1)
    ]


def library_function(name: str, body: Json) -> Json:
    return {
        "name": name,
        "description": "Function Block library entry",
        "tags": [],
        "inputs": body.get("inputs", []),
        "outputs": body.get("outputs", []),
        "variables": body.get("variables", []),
        "dependencies": {"functions": [], "plugins": []},
        "workflow": {"nodes": body["nodes"], "edges": chain(body["nodes"])},
        "version": "1.0.0",
        "changelog": "Initial release",
        "details": "Function Block details",
    }


def function_block(label: str, **data: Any) -> Json:
    return {
        "id": BLOCK_ID,
        "type": "workflowNode",
        "position": {"x": 300, "y": 200},
        "data": {
            "label": label,
            "elementType": "function",
            "nodeType": "function",
            "category": "function",
            "version": "1.0.0",
            "hasNewerVersion": False,
            "expressionFields": [],
            "templateFields": [],
            "config": {"values": {}, "outputBindings": {}, "profileBindings": []},
            **data,
        },
    }


def local_block(body: Json) -> Json:
    definition = {
        "name": "Saved_Fn",
        "inputs": body.get("inputs", []),
        "outputs": body.get("outputs", []),
        "variables": body.get("variables", []),
        "workflow": {"nodes": body["nodes"], "edges": chain(body["nodes"])},
    }
    return function_block("Saved_Fn", functionLifecycle="local", localDefinition=definition)


def draft_block(source: Json, body: Json) -> Json:
    return function_block(
        "Saved_Fn",
        functionLifecycle="shared",
        functionId=source["id"],
        functionVersion="1.0.0",
        originalLibraryName=source["name"],
        editMode=True,
        upstreamLink={"functionId": source["id"], "sourceVersion": "1.0.0"},
        draft={
            "name": source["name"],
            "description": "",
            "tags": [],
            "inputs": body.get("inputs", []),
            "outputs": body.get("outputs", []),
            "variables": body.get("variables", []),
            "dependencies": {"functions": [], "plugins": []},
            "workflow": {"nodes": body["nodes"], "edges": chain(body["nodes"])},
        },
    )


def payload_of(name: str, nodes: list[Json]) -> Json:
    return {
        "name": name,
        "version": "1.0.0",
        "description": "Function Block save",
        "workflow": {"nodes": nodes, "edges": chain(nodes)},
        "variables": {},
        "metadata": {},
    }


def setter_block(node_id: str, label: str, rows: Json) -> Json:
    return block(node_id, "variable-setter", {"variables": rows}, label=label)


def csv_block(node_id: str, label: str, bindings: dict[str, str]) -> Json:
    node = block(
        node_id,
        "csv-parser",
        {
            "operation": "parse",
            "csv_content": "a,b\n1,2\n3,4",
            "delimiter": ",",
            "has_header": True,
        },
        label=label,
        node_type="plugin",
    )
    node["data"]["config"]["outputBindings"] = bindings
    return node


def template_log(node_id: str, label: str, message: str) -> Json:
    return log_block(node_id, message, label=label, expressionFields=[], templateFields=["message"])


def messages_of(response: Any, code: str) -> list[str]:
    return [message for found, message in refused_findings(response) if found == code]


class Surfaces:
    """Saves a Function body on one surface and reads what each surface stored."""

    def __init__(self, client: TestClient) -> None:
        self.client = client
        source = client.post("/functions", json=library_function(self.name("src"), {"nodes": []}))
        assert source.status_code == 201, source.text
        self.source = {"id": source.json()["data"]["id"], "name": source.json()["data"]["name"]}

    @staticmethod
    def name(what: str) -> str:
        return f"zz-{what}-{uuid.uuid4().hex[:6]}"

    def save(self, surface: str, body: Json) -> tuple[str, Any]:
        name = self.name("refusal")
        if surface == LIBRARY:
            return name, self.client.post("/functions", json=library_function(name, body))
        node = local_block(body) if surface == LOCAL else draft_block(self.source, body)
        return name, self.client.post("/tests", json=payload_of(name, [node]))

    def stored(self, surface: str, name: str) -> list[str]:
        route = "/functions" if surface == LIBRARY else "/tests"
        rows = self.client.get(f"{route}?per_page=100").json()["data"]
        return [row["id"] for row in rows if row["name"] == name]

    def refused(self, surface: str, body: Json) -> Any:
        name, response = self.save(surface, body)
        assert response.status_code == 422, response.text
        assert self.stored(surface, name) == []
        return response


@pytest.fixture
def surfaces() -> Iterator[Surfaces]:
    with started_app() as client:
        yield Surfaces(client)


class TestRefusedOnEverySurface:
    """An unknown Block type and an expression that changes data are refused on every surface."""

    @pytest.mark.parametrize("surface", SURFACES)
    def test_an_unknown_block_type(self, surfaces: Surfaces, surface: str) -> None:
        body = {"nodes": [block("x-1", "x", {}, label="Mystery")]}

        response = surfaces.refused(surface, body)

        assert messages_of(response, "UNKNOWN_BLOCK_TYPE") == ["Unknown block type: 'x'"]

    @pytest.mark.parametrize("surface", SURFACES)
    def test_an_expression_that_changes_data(self, surfaces: Surfaces, surface: str) -> None:
        body = {
            "variables": [{"name": "rows", "type": "array", "value": [1]}],
            "nodes": [log_block("mutating-log", "str(rows.append(9))", label="Mutating Log")],
        }

        response = surfaces.refused(surface, body)

        assert messages_of(response, "EXPRESSION_CHANGES_DATA") == [CHANGES_DATA]


class TestBlockDescription:
    """A library save refuses a Block description over 64 characters."""

    def _described(self, description: str) -> Json:
        return {
            "nodes": [
                log_block("described-log", "'hi'", label="Described Log", description=description)
            ]
        }

    def test_65_characters_are_refused(self, surfaces: Surfaces) -> None:
        response = surfaces.refused(LIBRARY, self._described("d" * 65))

        assert messages_of(response, "DESCRIPTION_TOO_LONG") == [
            "Block description must be at most 64 characters"
        ]

    def test_64_characters_fit(self, surfaces: Surfaces) -> None:
        _name, response = surfaces.save(LIBRARY, self._described("d" * 64))

        assert response.status_code == 201, response.text


def flag_body(**extra: Any) -> Json:
    return {
        "inputs": [{"name": "flag", "type": "boolean", "description": "", **extra}],
        "nodes": [log_block("flag-log", "str(flag)", label="Print Flag")],
    }


class TestBooleanInputDefault:
    """A true / false input with no default is refused in an edit-mode draft and a library save."""

    @pytest.mark.parametrize("surface", [DRAFT, LIBRARY])
    @pytest.mark.parametrize(
        "extra",
        [
            pytest.param({"required": False, "default": None}, id="optional"),
            pytest.param({"required": True}, id="Required"),
        ],
    )
    def test_no_default_is_refused(self, surfaces: Surfaces, surface: str, extra: Json) -> None:
        response = surfaces.refused(surface, flag_body(**extra))

        assert messages_of(response, "BOOLEAN_INPUT_NO_DEFAULT") == [
            "Boolean input 'flag' needs a default"
        ]

    def test_with_a_default_the_draft_saves_and_keeps_it(self, surfaces: Surfaces) -> None:
        _name, response = surfaces.save(DRAFT, flag_body(required=False, default=False))

        assert response.status_code == 201, response.text
        stored = surfaces.client.get(f"/tests/{response.json()['data']['id']}").json()["data"]
        node = next(n for n in stored["workflow"]["nodes"] if n["id"] == BLOCK_ID)
        assert [(i["name"], i["default"]) for i in node["data"]["draft"]["inputs"]] == [
            ("flag", False)
        ]


DECLARED: Json = {
    "inputs": [
        {"name": "who", "type": "string", "required": False, "default": None, "description": ""}
    ],
    "outputs": [{"name": "rows", "type": "integer", "description": ""}],
    "variables": [{"name": "seen", "type": "string", "value": ""}],
}
SITES = [
    pytest.param(
        lambda name: template_log("tpl-log", "Template Log", f"Hi {{{{ {name} }}}}"),
        "who",
        id="a Template marker",
    ),
    pytest.param(
        lambda name: csv_block("count-csv", "Count Rows", {"row_count": name}),
        "rows",
        id="an output target",
    ),
    pytest.param(
        lambda name: setter_block("name-set", "Set Name", {name: "v"}),
        "seen",
        id="a Setter target",
    ),
]


class TestUndeclaredNames:
    """An undeclared name in a Template, an output or a Setter target is refused everywhere."""

    @pytest.mark.parametrize("surface", SURFACES)
    @pytest.mark.parametrize(("site", "declared"), SITES)
    def test_an_undeclared_name_is_refused(
        self, surfaces: Surfaces, surface: str, site: Any, declared: str
    ) -> None:
        response = surfaces.refused(surface, {**DECLARED, "nodes": [site("nope")]})

        assert messages_of(response, "UNRESOLVED_VARIABLE_REFERENCE") == [UNKNOWN_NOPE]

    @pytest.mark.parametrize("surface", SURFACES)
    @pytest.mark.parametrize(("site", "declared"), SITES)
    def test_the_declared_name_saves(
        self, surfaces: Surfaces, surface: str, site: Any, declared: str
    ) -> None:
        _name, response = surfaces.save(surface, {**DECLARED, "nodes": [site(declared)]})

        assert response.status_code == 201, response.text

    @pytest.mark.parametrize("surface", SURFACES)
    def test_a_setter_writing_a_declared_input_is_refused(
        self, surfaces: Surfaces, surface: str
    ) -> None:
        body = {
            "inputs": [
                {
                    "name": "x",
                    "type": "string",
                    "required": False,
                    "default": None,
                    "description": "",
                }
            ],
            "nodes": [setter_block("write-input", "Write Input", {"x": "v"})],
        }

        response = surfaces.refused(surface, body)

        assert messages_of(response, "INPUT_WRITE_FORBIDDEN") == [
            "Writes to declared input 'x'; inputs are read-only"
        ]
        assert messages_of(response, "UNRESOLVED_VARIABLE_REFERENCE") == []

    @pytest.mark.parametrize("surface", SURFACES)
    def test_an_output_binding_writing_a_declared_input_is_refused(
        self, surfaces: Surfaces, surface: str
    ) -> None:
        writer = log_block("inner-log", "'attempting input write'", label="Log")
        writer["data"]["config"]["outputBindings"] = {"line": "x"}
        body = {"inputs": [{"name": "x", "type": "string", "required": True}], "nodes": [writer]}

        response = surfaces.refused(surface, body)

        assert messages_of(response, "INPUT_WRITE_FORBIDDEN") == [
            "Writes to declared input 'x'; inputs are read-only"
        ]


def unknown_name_nodes() -> list[Json]:
    body = {
        "nodes": [log_block("fn-log", "f'{bad}'", label="Read Bad")],
        "variables": [
            {"name": "bad", "type": "integer", "value": "nope + 1", "isExpression": True}
        ],
    }
    node = local_block(body)
    node["data"]["localDefinition"]["name"] = "Expr_Scope"
    node["data"]["label"] = "Expr_Scope"
    return [node]


class TestAnUnknownNameInALocalExpression:
    """An unknown name in a Function-local expression is named by the check and refused on save."""

    def test_the_check_names_it(self, surfaces: Surfaces) -> None:
        from wavecore.api.services.tests import service as test_service

        test_id = str(uuid.uuid4())
        nodes = unknown_name_nodes()
        test_service._save_test(
            {
                "id": test_id,
                "name": surfaces.name("fn-val-expr"),
                "version": "1.0.0",
                "workflow": {"nodes": nodes, "edges": chain(nodes)},
                "variables": {},
                "metadata": {},
            }
        )

        response = surfaces.client.post(f"/tests/{test_id}/validate?context=load")

        if response.status_code == 200:
            errors = response.json()["data"]["errors"]
        else:
            errors = response.json()["error"]["details"][0]["errors"]
        unresolved = [e["message"] for e in errors if e["code"] == "UNRESOLVED_VARIABLE_REFERENCE"]
        assert UNKNOWN_NOPE in unresolved, errors

    def test_the_save_refuses_it(self, surfaces: Surfaces) -> None:
        name = surfaces.name("fn-val-expr-save")

        response = surfaces.client.post("/tests", json=payload_of(name, unknown_name_nodes()))

        assert response.status_code == 422, response.text
        assert surfaces.stored(LOCAL, name) == []
