"""Seal/unseal helpers and secret-surface locators (REQ-4.5.1)."""

import copy
from collections.abc import Callable, Collection, Iterator, Mapping, MutableMapping
from dataclasses import dataclass
from typing import Any

from wavecore.core.functions.references import function_holders, iter_blocks
from wavecore.core.nested_walk import Below, Step, map_nested, run_walk, walk_in_order
from wavecore.core.secrets import masking_settings
from wavecore.core.secrets.key_provider import get_cipher
from wavecore.core.secrets.masking import MASK_PLACEHOLDER, holds_secret_value, structural_mask

_SETTER_ELEMENT_TYPE = "variable-setter"
_SETTER_ROW_PLACE = "variables."

_SETTER = "setter"
_SETTER_TYPES = "setter-types"
_CREDENTIAL = "credential"
_LOCAL = "local"
_OUTPUT = "output"
_DECLARED = frozenset({_LOCAL, _OUTPUT})
_FUNCTION_KINDS = _DECLARED
_REPORTED = frozenset({_SETTER, _CREDENTIAL, _LOCAL, _OUTPUT})
_ALL = _REPORTED | {_SETTER_TYPES}

SecretInputNames = Callable[[Mapping[str, Any]], Collection[str]]
_Transform = Callable[[Any], Any]


def seal_value(value: Any) -> Any:
    """The one sealing step: a held value becomes an envelope, an empty one stays as it is."""
    return get_cipher().seal(value) if holds_secret_value(value) else value


def unseal_all(obj: Any) -> Any:
    """Unseal every envelope in a nested structure; copies, never mutates."""
    cipher = get_cipher()
    return map_nested(
        obj, lambda item: item if isinstance(item, dict | list) else cipher.unseal(item)
    )


def seal_variables(variables: dict[str, Any]) -> dict[str, Any]:
    """Copy a name-keyed variables dict, sealing each secret-flagged entry's value."""
    result: dict[str, Any] = {}
    for name, var_info in variables.items():
        if isinstance(var_info, dict) and var_info.get("secret") and "value" in var_info:
            result[name] = {**var_info, "value": seal_value(var_info["value"])}
        else:
            result[name] = var_info
    return result


def unseal_variables(variables: dict[str, Any]) -> dict[str, Any]:
    """Copy a name-keyed variables dict, unsealing each secret-flagged entry's value."""
    result: dict[str, Any] = {}
    for name, var_info in variables.items():
        if isinstance(var_info, dict) and var_info.get("secret") and "value" in var_info:
            result[name] = {**var_info, "value": get_cipher().unseal(var_info["value"])}
        else:
            result[name] = var_info
    return result


def _sealed_field(field: str, value: Any) -> Any:
    """The sealed form of one profile field, or the value unchanged."""
    from wavecore.api.services.profiles._common import (
        SECRET_FIELDS,
        _is_typed_entry,
        _is_typed_secret,
    )

    if _is_typed_secret(value):
        return {**value, "value": seal_value(value["value"])} if "value" in value else value
    if _is_typed_entry(value):
        return value
    if field in SECRET_FIELDS:
        return seal_value(value)
    return value


def seal_profile(config: dict[str, Any], profile_type: str) -> dict[str, Any]:
    """Copy a profile config, sealing the per-type secret credential fields."""
    # Function-level import: profiles/_common imports this module back at load time.
    from wavecore.api.services.profiles._common import TYPE_SCHEMAS, _is_typed_entry

    result = {field: _sealed_field(field, value) for field, value in config.items()}

    properties = TYPE_SCHEMAS.get(profile_type, {}).get("properties", {})
    for field, field_schema in properties.items():
        if not field_schema.get("secret") or field not in result:
            continue
        value = result[field]
        if _is_typed_entry(value):
            # A declared secret seals whatever its wrapper's flag says (REQ-5.2.4.8).
            result[field] = _sealed_field(field, {**value, "secret": True})
        else:
            result[field] = seal_value(value)

    return result


# ---------------------------------------------------------------------------
# The one walk over every place a workflow or a Function definition holds a secret
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class _Slot:
    """One secret place: its address, its name, the mapping holding it and its owner."""

    place: tuple[str, ...]
    name: str
    holder: MutableMapping[Any, Any]
    key: Any
    kind: str
    owner: MutableMapping[str, Any]

    @property
    def value(self) -> Any:
        return self.holder[self.key]


def setter_secret_target(node: Mapping[str, Any]) -> tuple[dict[str, Any], list[str]] | None:
    """A Variable Setter's rows and the row names its `config.secretFields` marks secret, or
    None when ``node`` is not a Setter holding a rows map (REQ-3.4.1.14)."""
    data = node.get("data")
    if not isinstance(data, dict) or data.get("elementType") != _SETTER_ELEMENT_TYPE:
        return None
    config = data.get("config")
    values = config.get("values") if isinstance(config, dict) else None
    variables = values.get("variables") if isinstance(values, dict) else None
    if not isinstance(config, dict) or not isinstance(variables, dict):
        return None
    marks = config.get("secretFields")
    rows = [
        mark.removeprefix(_SETTER_ROW_PLACE)
        for mark in (marks if isinstance(marks, list) else [])
        if isinstance(mark, str) and mark.startswith(_SETTER_ROW_PLACE)
    ]
    return variables, rows


def _own_definition(data: Mapping[str, Any]) -> Any:
    """The Function definition a Function Block carries itself, the one its run executes."""
    if data.get("functionLifecycle", "local") == "local":
        return data.get("localDefinition")
    return data.get("draft") if data.get("editMode") else None


def _secret_field_names(
    data: Mapping[str, Any], secret_inputs: SecretInputNames | None
) -> set[str]:
    """The secret fields a Block declares: a plugin's credentials, a Function Block's secret
    inputs, read from the Block's schema; ``secret_inputs`` names a pinned version's own."""
    from wavecore.api.services.block_schema import block_schema

    pinned = _own_definition(data) is None and bool(data.get("functionId"))
    if pinned and secret_inputs is not None:
        return {str(name) for name in secret_inputs(data)}
    return {
        str(field["name"])
        for field in block_schema(data).fields
        if isinstance(field, Mapping) and field.get("secret")
    }


def _field_credential_target(
    data: Any, secret_inputs: SecretInputNames | None
) -> tuple[dict[str, Any], set[str]] | None:
    """The (config-values map, secret field names) of a Block declaring secret fields, or
    None (REQ-3.1.3.18, REQ-3.1.2.9)."""
    if not isinstance(data, dict):
        return None
    config = data.get("config")
    values = config.get("values") if isinstance(config, dict) else None
    if not isinstance(values, dict):
        return None
    names = _secret_field_names(data, secret_inputs)
    # Expression / template mode stores the expression text, not a literal secret.
    names -= {str(field) for field in data.get("expressionFields") or []}
    names -= {str(field) for field in data.get("templateFields") or []}
    return (values, names) if names else None


def _setter_slots(node: dict[str, Any], place: tuple[str, ...]) -> Iterator[_Slot]:
    target = setter_secret_target(node)
    if target is None:
        return
    variables, secret_rows = target
    data = node["data"]
    # Expression / template mode stores the source text, not a literal secret.
    sources = {str(place) for place in data.get("expressionFields") or []}
    sources |= {str(place) for place in data.get("templateFields") or []}
    # A secret row's element types name its keys, so they travel with its value.
    element_types = data.get("elementTypes")
    for row in secret_rows:
        if f"{_SETTER_ROW_PLACE}{row}" in sources:
            continue
        if row in variables:
            yield _Slot((*place, _SETTER, row), row, variables, row, _SETTER, data)
        types_key = f"{_SETTER_ROW_PLACE}{row}"
        if isinstance(element_types, dict) and types_key in element_types:
            types_place = (*place, _SETTER_TYPES, row)
            yield _Slot(types_place, row, element_types, types_key, _SETTER_TYPES, data)


def _credential_slots(
    node: dict[str, Any], place: tuple[str, ...], secret_inputs: SecretInputNames | None
) -> Iterator[_Slot]:
    target = _field_credential_target(node.get("data"), secret_inputs)
    if target is None:
        return
    values, names = target
    for key in sorted(names):
        if key in values:
            yield _Slot((*place, _CREDENTIAL, key), key, values, key, _CREDENTIAL, values)


def _is_secret(entry: Mapping[str, Any]) -> bool:
    """A declared entry flagged secret; the browser's form of it says ``isSecret``."""
    return bool(entry.get("secret") or entry.get("isSecret"))


def _declared_slots(
    entries: Any, place: tuple[str, ...], key: str, kind: str, echoed: bool
) -> Iterator[_Slot]:
    """Secret entries; with ``echoed``, also an entry echoing the mask with its flag dropped."""
    for entry in entries if isinstance(entries, list) else []:
        if not isinstance(entry, dict) or key not in entry:
            continue
        if _is_secret(entry) or (echoed and entry[key] == MASK_PLACEHOLDER):
            name = str(entry.get("name", ""))
            yield _Slot((*place, kind, name), name, entry, key, kind, entry)


def _definition_slots(
    definition: Any,
    place: tuple[str, ...],
    secret_inputs: SecretInputNames | None,
    echoed: bool = False,
) -> Iterator[_Slot]:
    if not isinstance(definition, dict):
        return
    yield from _own_slots(definition, place, echoed)
    yield from _workflow_slots(definition.get("workflow"), (*place, "nodes"), secret_inputs, echoed)


def _own_slots(
    definition: Mapping[str, Any], place: tuple[str, ...], echoed: bool
) -> Iterator[_Slot]:
    yield from _declared_slots(definition.get("variables"), place, "value", _LOCAL, echoed)
    yield from _declared_slots(definition.get("outputs"), place, "default", _OUTPUT, echoed)


def _workflow_slots(
    workflow: Any,
    place: tuple[str, ...],
    secret_inputs: SecretInputNames | None,
    echoed: bool = False,
) -> Iterator[_Slot]:
    return walk_in_order(_blocks_slots, workflow, place, secret_inputs, echoed)


def _blocks_slots(
    workflow: Any,
    place: tuple[str, ...],
    secret_inputs: SecretInputNames | None,
    echoed: bool,
) -> Iterator[_Slot | Below]:
    nodes = workflow.get("nodes") if isinstance(workflow, dict) else None
    for index, node in enumerate(nodes if isinstance(nodes, list) else []):
        if not isinstance(node, dict):
            continue
        node_place = (*place, str(node.get("id") or f"#{index}"))
        yield from _setter_slots(node, node_place)
        yield from _credential_slots(node, node_place, secret_inputs)
        for position, holder in enumerate(function_holders({"nodes": [node]})):
            holder_place = (*node_place, f"fn{position}")
            yield from _own_slots(holder, holder_place, echoed)
            yield Below((holder.get("workflow"), (*holder_place, "nodes"), secret_inputs, echoed))


_SlotSource = Callable[[Any], Iterator[_Slot]]


def _workflow_source(
    secret_inputs: SecretInputNames | None = None, *, echoed: bool = False
) -> _SlotSource:
    return lambda workflow: _workflow_slots(workflow, (), secret_inputs, echoed)


def _definition_source(
    secret_inputs: SecretInputNames | None = None, *, echoed: bool = False
) -> _SlotSource:
    return lambda definition: _definition_slots(definition, (), secret_inputs, echoed)


def _credential_value(value: Any, transform: _Transform) -> Any:
    """A map credential carries its secrets in the values; the keys name them and stay
    readable, so the map keeps its shape and its type across a seal and a reveal."""
    if isinstance(value, dict):
        return {key: transform(item) for key, item in value.items()}
    return transform(value)


def _apply(slot: _Slot, transform: _Transform) -> None:
    value = slot.value
    if slot.kind == _CREDENTIAL:
        slot.holder[slot.key] = _credential_value(value, transform)
    else:
        slot.holder[slot.key] = transform(value)


def _transformed[Document](
    document: Document, source: _SlotSource, transform: _Transform
) -> Document:
    result = copy.deepcopy(document)
    for slot in source(result):
        _apply(slot, transform)
    return result


def _mask(slot: _Slot) -> None:
    """A masked secret shows the placeholder; nothing beside it names its keys (REQ-3.1.3.5)."""
    if slot.kind == _SETTER_TYPES:
        del slot.holder[slot.key]
        if not slot.holder:
            slot.owner.pop("elementTypes", None)
        return
    if slot.kind in _DECLARED and holds_secret_value(slot.value):
        slot.owner.pop("elementTypes", None)
        if not slot.owner.get("isSecret"):
            slot.owner["masked"] = True
    _apply(slot, structural_mask)


def _masked[Document](document: Document, source: _SlotSource, kinds: Any) -> Document:
    result = copy.deepcopy(document)
    for slot in source(result):
        if slot.kind in kinds:
            _mask(slot)
    return result


def _shown[Document](document: Document, source: _SlotSource) -> Document:
    """A read: Function secrets and credentials in the clear only while their reveal is on."""
    reveal_function = masking_settings.is_test_variables_revealed()
    reveal_credentials = masking_settings.is_credential_inputs_revealed()
    unseal = get_cipher().unseal
    result = copy.deepcopy(document)
    for slot in source(result):
        if slot.kind in _FUNCTION_KINDS:
            if reveal_function:
                _apply(slot, unseal)
            else:
                _mask(slot)
        elif slot.kind == _CREDENTIAL and reveal_credentials:
            _apply(slot, unseal)
    return result


def _kept(value: Any, kept: Any) -> Any:
    """The stored value where the placeholder stands; a map credential keeps each item."""
    return run_walk(_kept_step, value, kept)


def _kept_step(value: Any, kept: Any) -> Step[Any]:
    if isinstance(value, dict) and isinstance(kept, dict):
        items = {}
        for key, item in value.items():
            items[key] = yield item, kept.get(key)
        return items
    return kept if value == MASK_PLACEHOLDER and holds_secret_value(kept) else value


def _restore_companions(slot: _Slot, stored: _Slot, kept: Mapping[tuple[str, ...], _Slot]) -> None:
    """Restore what travels with a restored value: its element types while the type holds."""
    if slot.kind in _DECLARED:
        slot.owner.pop("elementTypes", None)
        if "elementTypes" in stored.owner and slot.owner.get("type") == stored.owner.get("type"):
            slot.owner["elementTypes"] = copy.deepcopy(stored.owner["elementTypes"])
        return
    if slot.kind != _SETTER:
        return
    stored_types = kept.get((*slot.place[:-2], _SETTER_TYPES, slot.place[-1]))
    if stored_types is not None:
        element_types = slot.owner.setdefault("elementTypes", {})
        if isinstance(element_types, dict):
            element_types.setdefault(stored_types.key, copy.deepcopy(stored_types.value))


def _restore(slot: _Slot, stored: _Slot | None, kept: Mapping[tuple[str, ...], _Slot]) -> None:
    if slot.kind in _DECLARED:
        slot.owner.pop("masked", None)
    if stored is None:
        return
    if slot.value == MASK_PLACEHOLDER and holds_secret_value(stored.value):
        _restore_companions(slot, stored, kept)
        if slot.kind in _DECLARED and not _is_secret(slot.owner):
            slot.owner["secret"] = True
    slot.holder[slot.key] = _kept(slot.value, stored.value)


def _restored[Document](
    submitted: Document, stored: Any, source: _SlotSource, echo_source: _SlotSource
) -> Document:
    """``echo_source`` also finds an echoed mask whose secret flag was dropped (REQ-3.1.3.5)."""
    kept = {slot.place: slot for slot in source(stored)}
    result = copy.deepcopy(submitted)
    for slot in echo_source(result):
        _restore(slot, kept.get(slot.place), kept)
    return result


def _place_by_name(slot: _Slot) -> tuple[str, ...]:
    return slot.place


def _place_by_id(slot: _Slot) -> tuple[str, ...]:
    """The place of an entry the browser gave an id, which a rename leaves alone."""
    entry_id = slot.owner.get("id") if slot.kind in _DECLARED else None
    return slot.place if entry_id is None else (*slot.place[:-1], "id", str(entry_id))


def _items(document: Any, source: _SlotSource, kinds: Any) -> list[tuple[str, Any]]:
    return [(slot.name, slot.value) for slot in source(document) if slot.kind in kinds]


# ---------------------------------------------------------------------------
# Workflows: a Test's or a Function body's, every nested body included
# ---------------------------------------------------------------------------


def collect_setter_secret_names(workflow: dict[str, Any]) -> set[str]:
    """The variable names every Variable Setter marks secret, at every depth."""
    names: set[str] = set()
    for block in iter_blocks(workflow):
        target = setter_secret_target(block)
        if target is not None:
            names.update(target[1])
    return names


def seal_workflow_node_secrets(
    workflow: dict[str, Any], *, secret_inputs: SecretInputNames | None = None
) -> dict[str, Any]:
    """Seal every secret a workflow holds; ``secret_inputs`` names a pinned Function's own."""
    return _transformed(workflow, _workflow_source(secret_inputs), seal_value)


def unseal_workflow_node_secrets(workflow: dict[str, Any]) -> dict[str, Any]:
    """Unseal every secret a workflow holds, at run-load."""
    return _transformed(workflow, _workflow_source(), get_cipher().unseal)


def mask_workflow_node_secrets(workflow: dict[str, Any]) -> dict[str, Any]:
    """Replace every secret a workflow holds with the placeholder (share-safe export)."""
    return _masked(workflow, _workflow_source(), _ALL)


def mask_workflow_function_secrets(workflow: dict[str, Any]) -> dict[str, Any]:
    """A workflow with its Function locals and output defaults masked."""
    return _masked(workflow, _workflow_source(), _FUNCTION_KINDS)


def read_workflow_secrets(workflow: dict[str, Any]) -> dict[str, Any]:
    """Read a workflow under the test-variables and credential-inputs reveals (REQ-3.1.3.17)."""
    return _shown(workflow, _workflow_source())


def transform_setter_node_secrets(
    workflow: dict[str, Any], transform: Callable[[Any], Any]
) -> dict[str, Any]:
    """Copy a workflow, applying ``transform`` to every secret value it holds."""
    return _transformed(workflow, _workflow_source(), transform)


def restore_masked_workflow_secrets(submitted: Any, stored: Any) -> Any:
    """A placeholder at a secret place keeps the secret stored at that same place."""
    return _restored(submitted, stored, _workflow_source(), _workflow_source(echoed=True))


def iter_workflow_secret_items(workflow: Any) -> list[tuple[str, Any]]:
    """Ordered ``(name, stored value)`` pairs for every secret a workflow holds."""
    return _items(workflow, _workflow_source(), _REPORTED)


def iter_function_secret_items(workflow: Any) -> list[tuple[str, Any]]:
    """Ordered ``(name, stored value)`` pairs of the Function locals and output defaults;
    a computed one holds its source text, which is not the secret, so it is left out."""
    return [
        (slot.name, slot.value)
        for slot in _workflow_source()(workflow)
        if slot.kind in _DECLARED
        and not (slot.owner.get("isExpression") or slot.owner.get("isTemplate"))
    ]


SETTER_ROW = _SETTER
CREDENTIAL = _CREDENTIAL
_SETTING_KINDS = frozenset({_SETTER, _CREDENTIAL})


@dataclass(frozen=True)
class SecretSetting:
    """A secret one block setting holds: its block ids outer to inner, kind, name and value."""

    blocks: tuple[str, ...]
    kind: str
    name: str
    value: Any


def iter_secret_settings(
    workflow: Any, *, secret_inputs: SecretInputNames | None = None
) -> list[SecretSetting]:
    """Every Setter row and credential field a workflow holds, at any depth."""
    # A slot's place is (block, "fnN", "nodes", block, ..., kind, name).
    return [
        SecretSetting(slot.place[:-2][::3], slot.kind, slot.name, slot.value)
        for slot in _workflow_slots(workflow, (), secret_inputs)
        if slot.kind in _SETTING_KINDS
    ]


FUNCTION_LOCAL = _LOCAL
FUNCTION_OUTPUT = _OUTPUT


def _holds_the_mask(slot: _Slot) -> bool:
    """A map credential holds the mask when any of its values is it."""
    if slot.kind == _CREDENTIAL and isinstance(slot.value, dict):
        return any(item == MASK_PLACEHOLDER for item in slot.value.values())
    return bool(slot.value == MASK_PLACEHOLDER)


def masked_secrets(
    workflow: Any, *, secret_inputs: SecretInputNames | None = None
) -> list[SecretSetting]:
    """Every secret place a workflow holds as the bare mask: a Function local or output default,
    a credential field or a secret Setter row, at any depth."""
    return [
        SecretSetting(slot.place[:-2][::3], slot.kind, slot.name, slot.value)
        for slot in _workflow_slots(workflow, (), secret_inputs)
        if slot.kind in _REPORTED and _holds_the_mask(slot)
    ]


def iter_plugin_credential_secret_items(workflow: dict[str, Any]) -> list[tuple[str, Any]]:
    """Ordered ``(field-name, stored-value)`` pairs for every declared credential field."""
    return _items(workflow, _workflow_source(), {_CREDENTIAL})


# ---------------------------------------------------------------------------
# Function definitions: a library version body or an export document
# ---------------------------------------------------------------------------


def seal_definition_secrets(
    definition: dict[str, Any], *, secret_inputs: SecretInputNames | None = None
) -> dict[str, Any]:
    """Seal every secret a Function definition holds: locals, output defaults, its workflow."""
    return _transformed(definition, _definition_source(secret_inputs), seal_value)


def unseal_definition_secrets(definition: dict[str, Any]) -> dict[str, Any]:
    """Unseal every secret a Function definition holds, at run-load."""
    return _transformed(definition, _definition_source(), get_cipher().unseal)


def mask_definition_secrets(definition: dict[str, Any]) -> dict[str, Any]:
    """Replace every secret a Function definition holds with the placeholder (export)."""
    return _masked(definition, _definition_source(), _ALL)


def mask_definition_function_secrets(definition: dict[str, Any]) -> dict[str, Any]:
    """A Function definition with its locals and output defaults masked."""
    return _masked(definition, _definition_source(), _FUNCTION_KINDS)


def read_definition_secrets(definition: dict[str, Any]) -> dict[str, Any]:
    """A read of a Function definition, by the reveal rules a workflow read follows."""
    return _shown(definition, _definition_source())


# A person's draft in the browser's form: `variables` is a list with ids, `workflow` the Blocks


def _seal_typed(value: Any) -> Any:
    return value if value == MASK_PLACEHOLDER else seal_value(value)


def seal_draft_secrets(draft: dict[str, Any], kept: Any, *, by_id: bool) -> dict[str, Any]:
    """The draft with every secret sealed, a placeholder filled from the ``kept`` draft's value
    of the same entry: the one with its id, or its name when ``kept`` is in the stored form."""
    place_of = _place_by_id if by_id else _place_by_name
    known = {place_of(slot): slot for slot in _definition_source()(kept)}
    result = copy.deepcopy(draft)
    for slot in _definition_source(echoed=True)(result):
        _restore(slot, known.get(place_of(slot)), known)
        _apply(slot, _seal_typed)
    return result


def draft_variable_secrets(draft: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    """The stored form of a sealed draft's own secret variables that hold a value, by name."""
    return {
        slot.name: {
            "secret": True,
            **{
                key: slot.owner[key]
                for key in ("type", "value", "elementTypes")
                if key in slot.owner
            },
        }
        for slot in _declared_slots(draft["variables"], (), "value", _LOCAL, False)
        if slot.value != MASK_PLACEHOLDER
    }


def holds_draft_secrets(draft: Mapping[str, Any]) -> bool:
    """Whether a sealed draft holds a secret's real value, not only placeholders."""
    return any(
        holds_secret_value(slot.value) and not _holds_the_mask(slot)
        for slot in _definition_source()(draft)
        if slot.kind in _REPORTED
    )


def own_secret_value(definition: Any, name: str) -> Any:
    """The stored value of a Function's own secret local or output default ``name``, else None."""
    return next(
        (
            slot.value
            for slot in _definition_source()(definition)
            if slot.kind in _DECLARED and len(slot.place) == 2 and slot.name == name
        ),
        None,
    )


def transform_definition_secrets(
    definition: dict[str, Any], transform: Callable[[Any], Any]
) -> dict[str, Any]:
    """Copy a Function definition, applying ``transform`` to every secret value it holds."""
    return _transformed(definition, _definition_source(), transform)


def restore_masked_definition_secrets(submitted: Any, stored: Any) -> Any:
    """A placeholder at a secret place keeps the secret stored at that same place."""
    return _restored(submitted, stored, _definition_source(), _definition_source(echoed=True))


def iter_definition_secret_items(definition: Any) -> list[tuple[str, Any]]:
    """Ordered ``(name, stored value)`` pairs for every secret a Function definition holds."""
    return _items(definition, _definition_source(), _REPORTED)
