"""Every walk over a person's data takes a value or a chain 1,500 levels deep."""

import os
import subprocess
import sys
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock

import pytest

from tests.mcp.conftest import seed_registries
from wavecore.api.config import write_back
from wavecore.api.config.loader import Config, ConfigSection
from wavecore.api.middleware import middleware_module
from wavecore.api.services import (
    block_node_checks,
    config_service,
    file_tree,
    typed_numbers,
    workflow_service,
)
from wavecore.api.services.executions import _storage as exec_storage
from wavecore.api.services.functions import import_export
from wavecore.api.services.opensearch_tools import check as query_check
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.tests import testdata_service
from wavecore.api.services.workbench import plugins as workbench_plugins
from wavecore.connectivity import url_credentials
from wavecore.connectivity.opensearch import _json_text, _query, _results, dql
from wavecore.connectivity.opensearch._fields import FieldList
from wavecore.connectivity.sql._errors import SqlFailure, map_error
from wavecore.controls import assertion_evaluator
from wavecore.core.artifacts import store
from wavecore.core.blocks.import_export import BlockImporter
from wavecore.core.dependencies.dependencies import DependencyGraph
from wavecore.core.expressions import template_escape
from wavecore.core.functions import references
from wavecore.core.layout import engine, revision
from wavecore.core.layout.change import layout_change
from wavecore.core.recipes import compiler, decompiler, parser, typed_elements, validator
from wavecore.core.recipes.model import RecipeDoc
from wavecore.core.secrets import owed, sealing
from wavecore.core.ssh.session_registry import SSHSessionRegistry
from wavecore.core.variables import element_types, print_form, usage
from wavecore.plugins import (
    _file_ops,
    _local_process_runtime,
    _opensearch_core,
    _python_bridge,
    _sftp_ops,
    python,
)

__all__ = ["seed_registries"]

DEPTH = 1500
LEAF = "the innermost value"
Json = dict[str, Any]


@pytest.fixture(autouse=True)
def _half_the_recursion_limit() -> Iterator[None]:
    """A walk that calls itself fails with a short traceback, which pytest prints fast."""
    limit = sys.getrecursionlimit()
    sys.setrecursionlimit(500)
    yield
    sys.setrecursionlimit(limit)


def _ignore(*_args: Any) -> None:
    """A run log nobody reads."""


# --- values ---------------------------------------------------------------------------------


def _maps_and_lists() -> Any:
    """Maps and lists in turn, DEPTH of them around one text."""
    value: Any = LEAF
    for level in range(DEPTH):
        value = {"k": value} if level % 2 else [value]
    return value


def _maps() -> Any:
    value: Any = LEAF
    for _ in range(DEPTH):
        value = {"k": value}
    return value


def _levels(value: Any) -> tuple[int, Any]:
    """How many maps and lists stand around the innermost value, and that value."""
    depth = 0
    while isinstance(value, dict | list) and value:
        value = value[0] if isinstance(value, list) else value["k"]
        depth += 1
    return depth, value


COPIES = [
    pytest.param(write_back._commented, id="config-write"),
    pytest.param(middleware_module._filter_sensitive_body, id="request-log"),
    pytest.param(exec_storage._yaml_safe, id="stored-run"),
    pytest.param(workbench_plugins._summarized_tables, id="inputs-and-outputs-lines"),
    pytest.param(url_credentials.mask_url_passwords_in, id="url-passwords"),
    pytest.param(element_types.to_platform_numbers, id="platform-numbers"),
    pytest.param(sealing.unseal_all, id="unseal"),
    pytest.param(compiler._stored_numbers, id="recipe-numbers"),
    pytest.param(compiler._as_written, id="recipe-literals"),
    pytest.param(
        lambda value: decompiler._plain_readback(value, template_place=False), id="recipe-readback"
    ),
    pytest.param(revision.without_condition_ids, id="block-comparison"),
    pytest.param(_python_bridge._encode, id="script-exports"),
    pytest.param(_python_bridge._decode, id="script-variables"),
    pytest.param(python._encode, id="variables-for-a-script"),
    pytest.param(python._decode, id="exports-of-a-script"),
]
TEXTS = [
    pytest.param(print_form.value_text, id="console"),
    pytest.param(print_form.encode_typed_json, id="typed-json"),
    pytest.param(template_escape.text_form, id="template"),
    pytest.param(typed_elements._json_text, id="recipe-element"),
    pytest.param(_json_text.dumps, id="opensearch"),
]


class TestValues:
    @pytest.mark.parametrize("walk", COPIES)
    def test_a_copy_keeps_every_level(self, walk: Callable[[Any], Any]) -> None:
        assert _levels(walk(_maps_and_lists())) == (DEPTH, LEAF)

    @pytest.mark.parametrize("walk", TEXTS)
    def test_the_text_holds_every_level(self, walk: Callable[[Any], str]) -> None:
        text = walk(_maps_and_lists())

        assert (text.count("["), text.count("{")) == (DEPTH // 2, DEPTH // 2)
        assert text.count(LEAF) == 1

    def test_the_masked_config_keeps_every_level(self) -> None:
        assert _levels(config_service._mask_sensitive_values(_maps())) == (DEPTH, LEAF)

    def test_an_artifact_that_is_no_circle_is_accepted(self) -> None:
        store._detect_circular_reference(_maps_and_lists())

    def test_a_value_a_script_could_not_export_is_found_at_the_bottom(self) -> None:
        marker = {_local_process_runtime._TYPE_KEY: _local_process_runtime._UNSUPPORTED}
        value: Any = marker
        for _ in range(DEPTH):
            value = [value]

        assert _local_process_runtime.holds_unsupported(value) is True

    def test_an_opensearch_answer_reads_and_flattens(self) -> None:
        text = '{"k":' * DEPTH + f'"{LEAF}"' + "}" * DEPTH
        assert _levels(_json_text.loads(text)) == (DEPTH, LEAF)

        assert _results._flat(_maps(), "") == {".".join(["k"] * DEPTH): LEAF}

    def test_the_fields_of_a_deep_query_are_found(self) -> None:
        query: Any = {"field": "host.name"}
        for level in range(DEPTH):
            query = {"bool": query} if level % 2 else [query]
        names: list[str] = []
        _query._dsl_fields(query, names)
        assert names == ["host.name"]

        aggregation: Any = {"field": "host.name"}
        for _ in range(DEPTH):
            aggregation = {"aggs": aggregation}
        assert _opensearch_core._field_values(aggregation) == ["host.name"]

    def test_the_editor_checks_a_deep_query(self) -> None:
        text = '{"bool":{"must":' * (DEPTH // 2) + '{"match_all":{}}' + "}}" * (DEPTH // 2)

        assert query_check.check("query_dsl", text, False, None, "") == []


# --- condition groups -----------------------------------------------------------------------


def _condition(**extra: Any) -> Json:
    return {
        "id": "innermost",
        "type": "literal",
        "variable": "count",
        "value_type": "integer",
        "operator": "equals",
        "reference_value": 7,
        **extra,
    }


def _groups(innermost: Json) -> list[Json]:
    """One condition inside DEPTH groups."""
    items = [innermost]
    for level in range(DEPTH):
        items = [{"id": f"g{level}", "type": "group", "items": items}]
    return items


def _innermost(items: Any, key: str = "items") -> tuple[int, Any]:
    depth = 0
    item = items[0]
    while key in item:
        item = item[key][0]
        depth += 1
    return depth, item


class TestConditionGroups:
    def test_the_condition_is_evaluated(self) -> None:
        held = assertion_evaluator.evaluate_assertions(_groups(_condition()), {"count": 7})
        broken = assertion_evaluator.evaluate_assertions(_groups(_condition()), {"count": 8})

        assert (held.passed, broken.passed) == (True, False)

    def test_a_missing_id_is_found_and_filled(self) -> None:
        items = _groups(_condition(id=""))
        assert test_service._has_missing_assertion_ids(items) is True

        assert test_service._fix_missing_assertion_ids(items) == 1

        assert test_service._has_missing_assertion_ids(items) is False

    def test_a_missing_and_or_is_found(self) -> None:
        items = _groups(_condition())
        assert assertion_evaluator.condition_join_problems(items, "assertions") == []
        items[0]["items"][0]["items"].append(_condition(id="second"))

        assert len(assertion_evaluator.condition_join_problems(items, "assertions")) == 1

    def test_the_variable_it_reads_is_found(self) -> None:
        found = list(usage.iter_condition_items({"assertions": _groups(_condition())}))

        assert len(found) == DEPTH + 1
        assert found[-1][0]["variable"] == "count"

    def test_a_recipe_stores_it(self) -> None:
        [stored] = [compiler._stored_condition_item(item) for item in _groups(_condition())]

        assert _innermost([stored])[0] == DEPTH

    def test_an_unknown_key_is_found(self) -> None:
        condition: Json = {"variable": "count", "operator": "equals", "value": 7, "extra": 8}
        for _ in range(DEPTH):
            condition = {"group": [condition]}
        findings: list[Json] = []

        parser._check_condition_keys(condition, "flow[0].assert[0]", findings)

        assert len(findings) == 1


# --- Function bodies and nested steps -------------------------------------------------------


def _setter(node_id: str) -> Json:
    return {
        "id": node_id,
        "type": "workflowNode",
        "data": {
            "elementType": "variable-setter",
            "nodeType": "control",
            "config": {
                "values": {"variables": {"token": "s"}},
                "secretFields": ["variables.token"],
            },
        },
    }


def _function_in_function() -> Json:
    """A workflow whose Function Block holds a Function Block, DEPTH times, a Setter innermost."""
    workflow: Json = {"nodes": [_setter("innermost")], "edges": []}
    for level in range(DEPTH):
        definition = {"name": f"f{level}", "inputs": [], "outputs": [], "workflow": workflow}
        data = {
            "elementType": "function",
            "nodeType": "function",
            "functionLifecycle": "local",
            "localDefinition": definition,
        }
        node = {"id": f"fn{level}", "type": "workflowNode", "data": data}
        workflow = {"nodes": [node], "edges": []}
    return workflow


def _loop_in_loop() -> tuple[list[Json], list[Json]]:
    """DEPTH For Loops, each the body of the one before, as canvas Blocks and wires."""
    nodes = [
        {
            "id": f"loop{level}",
            "type": "workflowNode",
            "position": {"x": 0, "y": 0},
            "data": {"elementType": "for", "nodeType": "control", "label": f"loop{level}"},
        }
        for level in range(DEPTH)
    ]
    edges: list[Json] = [{"id": "e0", "source": "start-node", "target": "loop0"}]
    edges += [
        {
            "id": f"e{level}",
            "source": f"loop{level - 1}",
            "target": f"loop{level}",
            "sourceHandle": "body",
        }
        for level in range(1, DEPTH)
    ]
    return nodes, edges


def _nested_steps() -> list[Json]:
    """DEPTH `for` steps, each the only step of the one before, a Log step innermost."""
    steps: list[Json] = [{"block": "log", "settings": {"message": "hi", "level": "INFO"}}]
    for _ in range(DEPTH):
        steps = [{"for": {"count": 2, "body": steps}}]
    return steps


class TestFunctionBodies:
    def test_every_block_is_walked(self) -> None:
        blocks = list(references.iter_blocks(_function_in_function()))

        assert len(blocks) == DEPTH + 1
        assert blocks[-1]["id"] == "innermost"

    def test_the_innermost_secret_is_found(self) -> None:
        items = list(sealing.iter_workflow_secret_items(_function_in_function()))

        assert [value for _name, value in items] == ["s"]

    def test_an_owed_secret_is_searched_to_the_bottom(self) -> None:
        assert owed.owed_in_workflow(_function_in_function()) == []

    def test_a_save_stores_the_numbers_and_drops_the_defaults(self) -> None:
        workflow = _function_in_function()

        typed_numbers.store_workflow_numbers(workflow, {})
        test_service._drop_local_input_defaults(workflow)

        assert len(list(_bodies(workflow))) == DEPTH

    def test_the_lane_rule_reaches_every_body(self) -> None:
        assert block_node_checks.put_flow_wires_on_lanes(_function_in_function()) == []


def _bodies(workflow: Json) -> Iterator[Json]:
    while "localDefinition" in workflow["nodes"][0]["data"]:
        workflow = workflow["nodes"][0]["data"]["localDefinition"]["workflow"]
        yield workflow


class TestNestedBlocks:
    def test_they_are_laid_out_below_each_other(self) -> None:
        nodes, edges = _loop_in_loop()

        places = engine.layout_workflow(nodes, edges)

        tops = [places[node["id"]]["y"] for node in nodes]
        assert tops == sorted(set(tops))
        assert len(tops) == DEPTH

    def test_an_unchanged_flow_matches_block_by_block_and_stays(self) -> None:
        nodes, edges = _loop_in_loop()
        workflow = {"nodes": nodes, "edges": edges}

        matches = revision.match_blocks(workflow, workflow)

        assert matches == {node["id"]: node["id"] for node in nodes}
        assert len(layout_change(workflow, workflow, matches, {})) == DEPTH

    @pytest.mark.usefixtures("seed_registries")
    def test_nested_recipe_steps_are_checked_built_and_read_back(self) -> None:
        steps = _nested_steps()
        findings: list[Json] = []
        parser._walk_steps(steps, "flow", findings)
        assert findings == []
        doc = RecipeDoc(name="Deep", flow=steps)
        assert validator.validate_recipe_doc(doc) == []

        built = compiler._Emitter(doc, None).emit()

        nodes, edges = built["workflow"]["nodes"], built["workflow"]["edges"]
        assert len(nodes) == DEPTH + 1
        walker = decompiler._Walker(
            nodes,
            edges,
            decompiler.load_block_catalog(),
            decompiler.remote_execution_entry(),
            {},
            decompiler._LibraryNames(),
            declared_types={},
            losses=[],
        )
        flow = walker.flow()
        depth = 0
        while "for" in flow[0]:
            flow = flow[0]["for"]["body"]
            depth += 1
        assert (depth, flow[0]["block"]) == (DEPTH, "log")


# --- wires and references -------------------------------------------------------------------


def _chain() -> dict[str, list[str]]:
    """DEPTH names, each pointing to the next one."""
    links = {f"n{level}": [f"n{level + 1}"] for level in range(DEPTH - 1)}
    return {**links, f"n{DEPTH - 1}": []}


class TestWires:
    def test_a_long_flow_has_no_circle_and_is_reachable(self) -> None:
        nodes = [{"id": name, "type": "workflowNode"} for name in _chain()]
        edges = [
            {"id": f"e-{name}", "source": name, "target": target}
            for name, targets in _chain().items()
            for target in targets
        ]

        assert workflow_service._detect_cycles(set(_chain()), _chain(), "n0") == []
        assert workflow_service._find_unreachable_nodes(nodes, _chain(), "n0") == []
        assert test_service._cycle_dfs("n0", _chain(), set(), set(), []) is None
        outgoing = {edge["source"]: [edge] for edge in edges}
        assert decompiler._find_cycle({node["id"]: node for node in nodes}, outgoing) is None

    def test_the_circle_of_a_long_flow_is_named(self) -> None:
        links = {**_chain(), f"n{DEPTH - 1}": ["n0"]}

        [problem] = workflow_service._detect_cycles(set(links), links, "n0")

        assert problem.startswith("Workflow graph contains cycle: n0 -> n1 -> ")
        assert problem.endswith(f" -> n{DEPTH - 1} -> n0")
        assert test_service._cycle_dfs("n0", links, set(), set(), []) is not None

    def test_functions_that_use_each_other_are_ordered(self) -> None:
        ordered = import_export._dependency_first(_chain())

        assert ordered == [f"n{level}" for level in reversed(range(DEPTH))]

    def test_blocks_that_need_each_other_hold_no_circle(self) -> None:
        graph = {name: set(targets) for name, targets in _chain().items()}

        assert BlockImporter._graph_has_cycle(graph) is False
        assert BlockImporter._graph_has_cycle({**graph, f"n{DEPTH - 1}": {"n0"}}) is True

    def test_a_long_dependency_chain_is_measured(self) -> None:
        graph = DependencyGraph()
        graph.add_dependency_chain([(f"c{level}", "1.0.0") for level in range(DEPTH)])

        assert graph.has_cycles() is False
        assert graph.get_depth() == DEPTH


# --- DQL text -------------------------------------------------------------------------------


class TestDql:
    def test_nested_brackets_are_read_and_translated(self) -> None:
        text = "(" * DEPTH + "level:error" + ")" * DEPTH

        node = dql.parse(text)

        assert dql.field_names(node) == ["level"]

    def test_nested_nots_are_read_and_translated(self) -> None:
        node = dql.parse("not (" * DEPTH + "level:error" + ")" * DEPTH)

        assert dql.field_names(node) == ["level"]
        query = dql.to_query(node, FieldList([], {}))
        depth = 0
        while "bool" in query and "must_not" in query["bool"]:
            query = query["bool"]["must_not"]
            depth += 1
        assert depth == DEPTH

    def test_nested_value_lists_are_read(self) -> None:
        node = dql.parse("level:" + "(" * DEPTH + "error" + ")" * DEPTH)

        assert dql.field_names(node) == ["level"]


# --- folders --------------------------------------------------------------------------------


@pytest.fixture
def deep_folder(tmp_path: Path) -> Iterator[Path]:
    """A folder with DEPTH folders inside each other and one file at the bottom."""
    top = tmp_path / "deep"
    top.mkdir()
    here = os.open(top, os.O_RDONLY)
    for _ in range(DEPTH):
        os.mkdir("d", dir_fd=here)
        inner = os.open("d", os.O_RDONLY, dir_fd=here)
        os.close(here)
        here = inner
    file = os.open("last.txt", os.O_CREAT | os.O_WRONLY, dir_fd=here)
    os.write(file, b"12345")
    os.close(file)
    os.close(here)
    yield top
    # The standard library's own delete calls itself once per folder.
    subprocess.run(["rm", "-rf", "--", *map(str, tmp_path.iterdir())], check=True)


class TestFolders:
    def test_a_deep_folder_is_listed(self, deep_folder: Path) -> None:
        assert len(file_tree.walk_entries(deep_folder)) == DEPTH + 1

        listed = _file_ops.list_entries(str(deep_folder), "", True, False)
        assert listed["count"] == DEPTH + 1

    def test_a_deep_folder_is_measured(self, deep_folder: Path) -> None:
        assert _file_ops._folder_size(str(deep_folder)) == 5

    def test_a_deep_folder_is_copied(self, deep_folder: Path) -> None:
        copied = deep_folder.with_name("copy")

        _file_ops._copy_tree(str(deep_folder), str(copied))

        assert _file_ops._folder_size(str(copied)) == 5

    def test_a_deep_folder_is_read_for_an_upload(self, deep_folder: Path) -> None:
        assert len(_sftp_ops.walk_local(deep_folder, _ignore)) == DEPTH + 1

    def test_a_deep_test_data_folder_is_made(self, tmp_path: Path) -> None:
        folder = tmp_path.joinpath(*["d"] * DEPTH)

        try:
            testdata_service._ensure_folder(tmp_path, folder)
            assert folder.is_dir()
        finally:
            subprocess.run(["chmod", "-R", "u+rwX", str(tmp_path)], check=True)
            subprocess.run(["rm", "-rf", "--", str(tmp_path / "d")], check=True)


# --- parent sessions, and two short walks ---------------------------------------------------


class TestSshSessions:
    def test_a_long_chain_of_parents_closes_child_first(self) -> None:
        registry = SSHSessionRegistry()
        for level in range(DEPTH):
            parent = f"s{level - 1}" if level else None
            registry.register(
                f"s{level}", MagicMock(), parent, "host", None, None, connect_timeout=30
            )

        closed = registry.close("s0")

        assert closed == [f"s{level}" for level in reversed(range(DEPTH))]


class TestShortWalks:
    def test_a_config_section_inside_sections_is_written_out(self) -> None:
        section = ConfigSection({"k": LEAF})
        for _ in range(DEPTH - 1):
            section = ConfigSection({"k": section})

        assert _levels(Config._section_to_dict(section)) == (DEPTH, LEAF)

    def test_the_cause_behind_many_timeouts_is_named(self) -> None:
        error: BaseException = SqlFailure("the real cause", "Unreachable")
        for _ in range(DEPTH):
            outer = TimeoutError()
            outer.__cause__ = error
            error = outer

        assert map_error("postgresql", error, {"phase": "connect"}) == (
            "the real cause",
            "Unreachable",
        )
