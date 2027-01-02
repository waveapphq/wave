"""Ephemeral standalone Function run for the library View (REQ-3.2.1.1/.2)."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

from wavecore.api.exceptions import NotFoundException, UnprocessableEntityException
from wavecore.api.services import shared
from wavecore.api.services.functions import _storage as _function_storage
from wavecore.api.services.functions import service as function_service
from wavecore.api.services.workbench import service as workbench_service
from wavecore.core.secrets.sealing import unseal_definition_secrets


def _details(messages: list[str]) -> dict[str, list[dict[str, str]]]:
    return {"errors": [{"message": m} for m in messages]}


def _resolve_version_body(function_id: str, version: str) -> dict[str, Any]:
    try:
        return _function_storage.load_version(function_id, version)
    except LookupError as exc:
        msg = f"Function '{function_id}' version '{version}' not found"
        raise NotFoundException(message=msg, details=_details([msg])) from exc


def _refuse_draft(errors: list[dict[str, Any]]) -> None:
    msg = f"Function draft has {len(errors)} validation error(s)"
    raise UnprocessableEntityException(message=msg, details={"errors": errors})


def _refuse_invalid_draft(function_id: str, definition: dict[str, Any]) -> None:
    """Hold an unsealed draft to the checks a create runs."""
    structural = _function_storage.validate_structural(definition)
    if structural:
        _refuse_draft([{"message": message} for message in structural])
    try:
        # Checked as a Test run checks its Function bodies.
        function_service.refuse_invalid_body(function_id, definition, context="run")
    except function_service.SaveValidationError as exc:
        _refuse_draft(exc.errors)


def start_function_run(
    function_id: str,
    *,
    version: str | None,
    draft: Mapping[str, Any] | None,
    environment_id: str,
    debug: workbench_service.DebugRunOptions | None = None,
    session_id: str | None = None,
    variables: Mapping[str, Any] | None = None,
    function_variables: Iterable[Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """Run a published version of a Function, or an edit-mode draft of it, standalone."""
    try:
        _function_storage.load_function(function_id)
    except LookupError as exc:
        msg = f"Function '{function_id}' not found"
        details = {**_details([msg]), **shared.missing_details(entity=True)}
        raise NotFoundException(message=msg, details=details) from exc
    # What is gone is told before a problem of the draft.
    workbench_service.required_environment(environment_id)

    if version is None:
        msg = "'version' is required"
        raise UnprocessableEntityException(message=msg, details=_details([msg]))

    source = _resolve_version_body(function_id, version)
    body = source if draft is None else function_service.draft_over_source(draft, source)
    function_def = unseal_definition_secrets(body)
    workbench_service.note_standalone_secrets(
        function_def, function_id, variables, function_variables
    )
    if draft is not None:
        _refuse_invalid_draft(function_id, function_def)

    function_name = function_def.get("name") or "function"
    return workbench_service.start_standalone_function_run(
        function_def=function_def,
        function_name=function_name,
        function_id=function_id,
        environment_id=environment_id,
        debug=debug,
        session_id=session_id,
        variables=variables,
        function_variables=function_variables,
    )
