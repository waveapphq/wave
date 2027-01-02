"""Author tool handlers: recipe guide, dry-run validation, create, amend, readback.

Recipe problems always come back as data findings; creation and amendment persist
ONLY through the strict tests-service save pipeline and never partially. Amendment
refuses tests whose hand-built wiring a recipe cannot express.
"""

import contextlib
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

from wavecore.api.services.network import ssh_hosts
from wavecore.api.services.storage_paths import get_test_testdata_path
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.tests.service import SaveValidationError
from wavecore.core.recipes.compiler import compile_recipe
from wavecore.core.recipes.decompiler import decompile_test_data
from wavecore.core.recipes.model import finding
from wavecore.core.recipes.parser import parse_recipe
from wavecore.core.recipes.relay import map_platform_errors
from wavecore.core.secrets.file_reference import (
    SecretFileNotFoundError,
    SecretFileOutsideRootError,
    SecretsDirNotConfiguredError,
    read_secret_file,
)
from wavecore.core.secrets.owed import owed_in_test
from wavecore.core.utf8_text import dump_exact_yaml, load_exact_yaml, unencodable_place
from wavecore.mcp.tools._findings import owed_action_items

_GUIDE_DIR = Path(__file__).resolve().parent.parent / "guide"

NAME_CONFLICT_FIX = (
    "Choose a different test name, or amend the existing test with amend_test_from_recipe."
)

TARGET_NOT_EXPRESSIBLE_PROBLEM = (
    "The target test holds wiring or settings the recipe format cannot express; "
    "amending it through a recipe would drop them."
)
TARGET_NOT_EXPRESSIBLE_FIX = (
    "Edit this test directly in the workbench. Recipe amendment is available "
    "only for tests that round-trip fully."
)

SESSION_HELD_FIX = (
    "Another editor currently holds the workbench session. Ask them to release "
    "it or hand it over, then retry."
)

RUN_IN_PROGRESS_PROBLEM = "Another run is in progress"
RUN_IN_PROGRESS_FIX = "Wait for it to end or ask the person to stop it, then retry."


def session_held_finding(refusal: str) -> dict[str, Any]:
    """Why the workbench session cannot be borrowed: a run going in it, else the ``refusal``."""
    from wavecore.api.services.workbench import service as workbench_service

    problem, fix = refusal, SESSION_HELD_FIX
    if workbench_service.run_in_workbench() is not None:
        problem, fix = RUN_IN_PROGRESS_PROBLEM, RUN_IN_PROGRESS_FIX
    return finding("test", "SESSION_HELD", problem, fix)


def run_held_write(
    session_id: str | None,
    result_key: str,
    write: Callable[[], dict[str, Any]],
) -> dict[str, Any]:
    """Hold the workbench slot as the MCP around one atomic authoring write.

    A pending take-over is honored by the release after the write; a forced
    displacement mid-write leaves the release a no-op. A write during the session's
    own run or watched change leaves that holding as it is.
    """
    from wavecore.api.exceptions import ConflictException
    from wavecore.api.services.workbench import ownership
    from wavecore.mcp import state as mcp_state

    holder_id = session_id or "mcp"
    try:
        claimed = ownership.claim(holder_id, mcp_state.mcp_holder_label(holder_id), "mcp")
    except ConflictException as exc:
        return {result_key: False, "findings": [session_held_finding(exc.message)]}
    try:
        answer = write()
        if answer.get(result_key):
            ownership.note_write(holder_id)
        return answer
    finally:
        if claimed["started"]:
            with contextlib.suppress(ConflictException):
                ownership.release(holder_id, "handoff")


def get_recipe_guide() -> dict[str, Any]:
    """The recipe format guide and the packaged worked examples."""
    guide = (_GUIDE_DIR / "recipe-format.md").read_text(encoding="utf-8")
    examples: list[dict[str, str]] = []
    for path in sorted((_GUIDE_DIR / "examples").glob("*.yaml")):
        text = path.read_text(encoding="utf-8")
        document = yaml.safe_load(text)
        description = str(((document or {}).get("test") or {}).get("description") or "")
        examples.append({"name": path.stem, "description": description, "recipe": text})
    return {"guide": guide, "examples": examples}


def _with_conflict_fix(findings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    for item in findings:
        if item["code"] == "NAME_CONFLICT" and item["fix"] is None:
            item["fix"] = NAME_CONFLICT_FIX
    return findings


def create_check_findings(
    test_data: dict[str, Any], step_map: dict[str, str], *, check_name: bool = True
) -> list[dict[str, Any]]:
    """What the create pipeline would refuse in a compiled test, found without saving."""
    errors = test_service.validate_test_data_for_create(test_data, check_name=check_name)
    return _with_conflict_fix(map_platform_errors(errors, step_map))


TARGET_NOT_FOUND_FIX = "Check the reference with the list_tests tool"


def no_value_action_items(test_data: dict[str, Any]) -> list[dict[str, Any]]:
    """Manual action items for every secret place of the Test that holds nothing."""
    from wavecore.api.services.functions.service import secret_input_names

    return owed_action_items(owed_in_test(test_data, secret_inputs=secret_input_names))


def _target_not_expressible_finding() -> dict[str, Any]:
    return finding(
        "test",
        "TARGET_NOT_RECIPE_EXPRESSIBLE",
        TARGET_NOT_EXPRESSIBLE_PROBLEM,
        TARGET_NOT_EXPRESSIBLE_FIX,
    )


def _secret_file_finding(name: str, code: str, problem: str, fix: str) -> dict[str, Any]:
    return finding(f"variables.{name}", code, problem, fix)


def _read_referenced_secret(name: str, file_name: str) -> tuple[str | None, dict[str, Any] | None]:
    """(value, None) on success, or (None, finding) naming why the read failed."""
    try:
        return read_secret_file(file_name), None
    except SecretsDirNotConfiguredError:
        return None, _secret_file_finding(
            name,
            "SECRETS_DIR_NOT_CONFIGURED",
            "This deployment has no secrets input directory configured, so "
            "value_from_file cannot be used.",
            "Ask an administrator to configure it, or provide the value inline.",
        )
    except SecretFileOutsideRootError:
        return None, _secret_file_finding(
            name,
            "SECRET_FILE_OUTSIDE_ROOT",
            f"The secret file reference '{file_name}' resolves outside the "
            "configured secrets input directory and was rejected.",
            "Reference a file inside the configured secrets input directory.",
        )
    except SecretFileNotFoundError:
        return None, _secret_file_finding(
            name,
            "SECRET_FILE_NOT_FOUND",
            f"The secret file '{file_name}' was not found in the configured "
            "secrets input directory.",
            "Place the file in the configured secrets input directory or use a provided value.",
        )


def _resolve_secret_files(recipe: str) -> tuple[str, list[dict[str, Any]]]:
    """Resolve value_from_file secret vars to sealed-in-place values.

    Returns (recipe text, findings). With no value_from_file, the original text
    is returned unchanged; on any file error the findings are returned and the
    recipe is not rewritten.
    """
    try:
        document = load_exact_yaml(recipe)
    except yaml.YAMLError:
        return recipe, []
    if not isinstance(document, dict):
        return recipe, []
    # Left for the parser to report: it names the place.
    if unencodable_place(recipe, document, "the recipe") is not None:
        return recipe, []
    variables = document.get("variables")
    if not isinstance(variables, dict):
        return recipe, []

    findings: list[dict[str, Any]] = []
    changed = False
    for name, declaration in variables.items():
        if not isinstance(declaration, dict) or "value_from_file" not in declaration:
            continue
        file_name = str(declaration.get("value_from_file") or "")
        value, problem = _read_referenced_secret(str(name), file_name)
        if problem is not None:
            findings.append(problem)
            continue
        declaration.pop("value_from_file")
        declaration["value"] = value
        changed = True

    if findings:
        return recipe, findings
    if changed:
        return dump_exact_yaml(document), []
    return recipe, []


def _testdata_dirs_of(target: dict[str, Any]) -> list[str]:
    """The one root a recipe's testdata:// literals resolve against: the target's own folder."""
    return [str(get_test_testdata_path(str(target.get("id"))))]


def validate_recipe(recipe: str, test_ref: str | None = None) -> dict[str, Any]:
    """Dry-run validation; persists nothing. With test_ref, validate as an amendment."""
    from wavecore.api.exceptions import NotFoundException
    from wavecore.mcp.tools.discover import resolve_test

    doc, _parse_findings = parse_recipe(recipe)
    target: dict[str, Any] | None = None
    target_finding: dict[str, Any] | None = None
    if test_ref is not None:
        try:
            target = resolve_test(test_ref)
        except NotFoundException as exc:
            target_finding = finding("test", "TARGET_NOT_FOUND", exc.message, TARGET_NOT_FOUND_FIX)
    result = compile_recipe(
        recipe,
        testdata_dirs=_testdata_dirs_of(target) if target is not None else [],
        placement_defaults=ssh_hosts.placement_defaults(),
    )
    findings = list(result["findings"])
    if target_finding is not None:
        findings.append(target_finding)
    elif target is not None:
        findings.extend(_amend_dry_run_findings(result, target))
    elif result["test_data"] is not None:
        findings.extend(create_check_findings(result["test_data"], result["step_map"]))
    valid = not any(item["severity"] == "error" for item in findings)
    return {
        "valid": valid,
        "test_name": doc.name if doc is not None else None,
        "findings": findings,
    }


def name_conflict_finding(name: str, exclude_id: str | None = None) -> dict[str, Any] | None:
    """A NAME_CONFLICT finding when an existing (non-excluded) test shares the name."""
    for test in test_service._list_all_tests():
        if test.get("name") == name and str(test.get("id")) != exclude_id:
            return finding(
                "test",
                "NAME_CONFLICT",
                f"Test with name '{name}' already exists",
                NAME_CONFLICT_FIX,
            )
    return None


def _amend_dry_run_findings(result: dict[str, Any], target: dict[str, Any]) -> list[dict[str, Any]]:
    target_id = str(target.get("id"))
    findings: list[dict[str, Any]] = []
    if not decompile_test_data(target)["expressible"]:
        findings.append(_target_not_expressible_finding())
    test_data = result["test_data"]
    if test_data is not None:
        conflict = name_conflict_finding(str(test_data.get("name") or ""), target_id)
        if conflict is not None:
            findings.append(conflict)
        errors = test_service.validate_test_data_for_update(target_id, test_data)
        findings.extend(_with_conflict_fix(map_platform_errors(errors, result["step_map"])))
    return findings


def save_new_test(
    test_data: dict[str, Any],
    step_map: dict[str, str],
    compiled_findings: list[dict[str, Any]],
    result_key: str,
) -> dict[str, Any]:
    """Persist a compiled test through the strict create pipeline, or create nothing."""
    from wavecore.api.exceptions import ConflictException

    findings = list(compiled_findings)
    warnings = [item for item in findings if item["severity"] == "warning"]
    try:
        created = test_service.create_test(test_data)
    except ConflictException as exc:
        findings.append(finding("test", "NAME_CONFLICT", exc.message, NAME_CONFLICT_FIX))
        return {result_key: False, "findings": findings}
    except SaveValidationError as exc:
        findings.extend(_with_conflict_fix(map_platform_errors(exc.errors, step_map)))
        return {result_key: False, "findings": findings}
    return {
        result_key: True,
        "test_id": created["id"],
        "name": created["name"],
        "version": created["version"],
        "warnings": warnings,
        "repairs": created.get("repairs", []),
        "action_items": no_value_action_items(test_data),
    }


def create_test_from_recipe(recipe: str) -> dict[str, Any]:
    """Compile and persist through the strict create pipeline, or create nothing."""
    recipe, secret_findings = _resolve_secret_files(recipe)
    if secret_findings:
        return {"created": False, "findings": secret_findings}

    result = compile_recipe(
        recipe, testdata_dirs=[], placement_defaults=ssh_hosts.placement_defaults()
    )
    findings = list(result["findings"])
    if result["test_data"] is None:
        return {"created": False, "findings": findings}
    return save_new_test(result["test_data"], result["step_map"], findings, "created")


def get_test_recipe(test_ref: str) -> dict[str, Any]:
    """Readback a test as a recipe with an inexpressibility verdict (never destructive)."""
    from wavecore.mcp.tools.discover import resolve_test

    test = resolve_test(test_ref)
    readback = decompile_test_data(test)
    return {
        "test_id": test.get("id"),
        "name": test.get("name"),
        "version": test.get("version"),
        "recipe": readback["recipe"],
        "expressible": readback["expressible"],
        "inexpressible": readback["inexpressible"],
    }


def _stale_version_finding(recipe: str, target: dict[str, Any]) -> dict[str, Any] | None:
    """A readback carries the version it was taken from; if the test has moved on
    since, applying the whole recipe would silently discard the newer content."""
    from wavecore.core.recipes.parser import parse_recipe

    doc, _ = parse_recipe(recipe)
    submitted = doc.version if doc is not None else None
    current = str(target.get("version") or "")
    if not submitted or submitted == current:
        return None
    return finding(
        "test.version",
        "STALE_RECIPE_VERSION",
        f"This recipe was read back at version {submitted} but the test is now at {current}",
        "Read the test back again and re-apply your changes",
    )


@dataclass
class Amendment:
    """A test's revision, checked and ready to save over it."""

    # The stored test, as a read serves it.
    target: dict[str, Any]
    # The compiled revision: each Block it recognizes keeps its stored place and id.
    test_data: dict[str, Any]
    step_map: dict[str, str]
    findings: list[dict[str, Any]]
    # The stored test's fingerprint when the revision was made, to tell a save made since.
    fingerprint: str | None

    @property
    def target_id(self) -> str:
        return str(self.target.get("id"))


def prepare_amend(test_ref: str, recipe: str) -> tuple[Amendment | None, list[dict[str, Any]]]:
    """The checked revision of a fully-expressible test, or None and the findings refusing it."""
    from wavecore.core.recipes.amend import revise
    from wavecore.mcp.tools.discover import resolve_test

    target = resolve_test(test_ref)
    fingerprint = test_service.stored_fingerprint(str(target.get("id")))
    if not decompile_test_data(target)["expressible"]:
        return None, [_target_not_expressible_finding()]

    stale = _stale_version_finding(recipe, target)
    if stale is not None:
        return None, [stale]

    recipe, secret_findings = _resolve_secret_files(recipe)
    if secret_findings:
        return None, secret_findings

    result = compile_recipe(
        recipe,
        testdata_dirs=_testdata_dirs_of(target),
        placement_defaults=ssh_hosts.placement_defaults(),
    )
    findings = list(result["findings"])
    test_data = result["test_data"]
    if test_data is None:
        return None, findings

    conflict = name_conflict_finding(str(test_data.get("name") or ""), str(target.get("id")))
    if conflict is not None:
        return None, [*findings, conflict]

    step_map = revise(target.get("workflow") or {}, test_data["workflow"], result["step_map"])
    return Amendment(target, test_data, step_map, findings, fingerprint), findings


def amendment_check_findings(amendment: Amendment) -> list[dict[str, Any]]:
    """What the update pipeline would refuse in the revision, found without saving."""
    errors = test_service.validate_test_data_for_update(amendment.target_id, amendment.test_data)
    return _with_conflict_fix(map_platform_errors(errors, amendment.step_map))


def _saved_meanwhile_finding(amendment: Amendment) -> dict[str, Any] | None:
    """A watched change takes a while; a save of the test in that time is never overwritten."""
    current = test_service.stored_fingerprint(amendment.target_id)
    # A test deleted meanwhile is answered by the save, which finds nothing to update.
    if current is None or current == amendment.fingerprint:
        return None
    return finding(
        "test",
        "STALE_RECIPE_VERSION",
        "The test was saved elsewhere while the change played",
        "Read the test back again and re-apply your changes",
    )


def save_amendment(amendment: Amendment) -> dict[str, Any]:
    """Persist the revision through the strict update pipeline, or amend nothing."""
    from wavecore.api.exceptions import ConflictException

    findings = list(amendment.findings)
    moved_on = _saved_meanwhile_finding(amendment)
    if moved_on is not None:
        return {"amended": False, "findings": [*findings, moved_on]}
    warnings = [item for item in findings if item["severity"] == "warning"]
    try:
        updated = test_service.update_test(amendment.target_id, amendment.test_data, etag=None)
    except SaveValidationError as exc:
        findings.extend(_with_conflict_fix(map_platform_errors(exc.errors, amendment.step_map)))
        return {"amended": False, "findings": findings}
    except ConflictException as exc:
        findings.append(finding("test", "NAME_CONFLICT", exc.message, NAME_CONFLICT_FIX))
        return {"amended": False, "findings": findings}
    if updated is None:
        findings.append(
            finding(
                "test",
                "TARGET_NOT_FOUND",
                "The test was deleted before the change was saved",
                "If the test is still wanted, create it again from the recipe",
            )
        )
        return {"amended": False, "findings": findings}
    return {
        "amended": True,
        "test_id": updated["id"],
        "name": updated["name"],
        "version": updated["version"],
        "warnings": warnings,
        "repairs": updated.get("repairs", []),
        "action_items": no_value_action_items(amendment.test_data),
    }


def amend_test_from_recipe(test_ref: str, recipe: str) -> dict[str, Any]:
    """Recompile a fully-expressible test from a revised recipe, or amend nothing."""
    amendment, findings = prepare_amend(test_ref, recipe)
    if amendment is None:
        return {"amended": False, "findings": findings}
    return save_amendment(amendment)
