"""Save-time field check (REQ-3.1.1.5, REQ-3.1.2.4, REQ-3.1.2.11, REQ-3.4.2.2, REQ-3.5.0.3)."""

from __future__ import annotations

import re
from collections.abc import Collection, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, cast

from wavecore.core.execution.plugin_executor import VALUE_TYPE_CHECKS, refuses_null
from wavecore.core.number_rule import (
    NumberType,
    is_number_value,
    not_finite_name,
    number_problem,
    parse_number,
    plain_number_text,
)
from wavecore.core.secrets.cipher import is_secret_envelope
from wavecore.core.secrets.masking import MASK_PLACEHOLDER
from wavecore.core.table import Table
from wavecore.core.table_values import as_table
from wavecore.core.variables.element_types import element_types_problem, realize_declared_value
from wavecore.core.variables.value_checks import (
    NUMBER_TYPES,
    NumberForm,
    ValueProblem,
    declared_value_problem,
    number_value_problem,
    typed_value_numbers,
)
from wavecore.models.plugins import (
    get_param_attr,
    is_conditionally_required,
    is_param_required,
)


@dataclass(frozen=True)
class FieldFinding:
    """One field problem; each surface wraps it into its own finding shape."""

    code: str
    message: str
    fix: str | None
    field: str


def both_marks_finding(subject: str, place: str, code: str) -> FieldFinding:
    """A place marked both expression and template; the two marks exclude each other."""
    message = f"{subject} cannot be both an expression and a template"
    return FieldFinding(code, message, None, place)


def is_blank_expression(text: Any) -> bool:
    """An expression with no source text: nothing, empty or only spaces."""
    return text is None or (isinstance(text, str) and not text.strip())


def type_name(value: Any) -> str:
    """The value-type word a finding names for a stored value."""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int):
        return "integer"
    if isinstance(value, float | Decimal):
        return "float" if is_number_value(value) else not_finite_name(value)
    if isinstance(value, str):
        return "string"
    if isinstance(value, Table):
        return "table"
    if isinstance(value, list):
        return "array"
    if isinstance(value, dict):
        return "map"
    return type(value).__name__


def _declared_types(field: Any) -> list[str]:
    declared = get_param_attr(field, "type")
    listed = declared if isinstance(declared, list) else [declared]
    return [str(item) for item in listed if item]


def _realized_table(value: Any) -> Table | None:
    try:
        return as_table(value)
    except (KeyError, TypeError, ValueError):
        return None


def _fits(declared: str, value: Any) -> bool:
    if declared in NUMBER_TYPES:
        # Digit text is the number it stands for (REQ-3.1.3.14).
        return number_problem(value, cast(NumberType, declared)) is None
    check = VALUE_TYPE_CHECKS.get(declared)
    if check is None:
        return True
    if declared == "table":
        # A table field may name a CSV or Excel file instead of holding rows (SQL-7).
        return isinstance(value, str) or _realized_table(value) is not None
    return check(value)


def _is_empty(value: Any, declared: Sequence[str]) -> bool:
    """The Test save's empty rule; a value of another type counts as set."""
    if isinstance(value, str):
        return not value.strip()
    if "table" in declared:
        table = _realized_table(value)
        if table is not None:
            return len(table) == 0
    if isinstance(value, list | dict):
        return len(value) == 0
    return False


def _is_skipped(field: Any, value: Any) -> bool:
    """A picked variable name, a sealed secret and the mask are not literals to check."""
    if isinstance(value, str) and get_param_attr(field, "variable_ref", False):
        return True
    return is_secret_envelope(value) or value == MASK_PLACEHOLDER


def _null_findings(field: Any, name: str, block_id: str) -> list[FieldFinding]:
    """A null with a default is refused (REQ-3.1.3.21); without one, missing, or owed if secret."""
    if (
        get_param_attr(field, "default") is None
        or get_param_attr(field, "secret", False)
        or not refuses_null(field)
    ):
        return []
    return [
        FieldFinding(
            "INVALID_SETTING_VALUE",
            f"Setting '{name}' of block '{block_id}' cannot be null",
            "Leave the setting out to use its default",
            name,
        )
    ]


def _allowed_value_finding(
    field: Any, name: str, value: Any, declared: Sequence[str], block_id: str
) -> FieldFinding | None:
    allowed = get_param_attr(field, "enum_values")
    if not allowed:
        return None
    value_type = declared[0] if len(declared) == 1 else ""
    realized = list(allowed)
    if value_type in NUMBER_TYPES:
        value = realize_declared_value(value, value_type)
        realized = [realize_declared_value(item, value_type) for item in allowed]
    if value in realized:
        return None
    listed = ", ".join(str(item) for item in allowed)
    return FieldFinding(
        "INVALID_ENUM_VALUE",
        f"Setting '{name}' of block '{block_id}' must be one of: {listed}",
        "Use one of the listed values",
        name,
    )


def _exact(value: int | float | Decimal) -> int | Decimal:
    """A number as its exact value; a float by the literal it prints as."""
    return value if isinstance(value, int) else Decimal(plain_number_text(value))


def _exact_number(value: Any, declared: Sequence[str]) -> int | Decimal | None:
    """The exact number a literal holds for its bounds, or None when it holds none."""
    if isinstance(value, str):
        if "string" in declared:
            return None
        number_type = next(
            (item for item in declared if item in NUMBER_TYPES and _fits(item, value)), None
        )
        return None if number_type is None else parse_number(value, cast(NumberType, number_type))
    return _exact(value) if is_number_value(value) else None


def _bound_findings(
    field: Any, name: str, value: Any, declared: Sequence[str], block_id: str
) -> Iterator[FieldFinding]:
    exact = _exact_number(value, declared)
    if exact is None:
        return
    shown = value if isinstance(value, str) else plain_number_text(value)
    minimum = get_param_attr(field, "minimum")
    if minimum is not None and exact < _exact(minimum):
        yield FieldFinding(
            "SETTING_BELOW_MINIMUM",
            f"Setting '{name}' of block '{block_id}' must be at least {minimum}, got {shown}",
            f"Provide a value of at least {minimum}",
            name,
        )
    maximum = get_param_attr(field, "maximum")
    if maximum is not None and exact > _exact(maximum):
        yield FieldFinding(
            "SETTING_ABOVE_MAXIMUM",
            f"Setting '{name}' of block '{block_id}' must be at most {maximum}, got {shown}",
            f"Provide a value of at most {maximum}",
            name,
        )


def setting_type_finding(name: str, block_id: str, expected: str, value: Any) -> FieldFinding:
    """A setting whose value is not of its declared type."""
    return FieldFinding(
        "INVALID_SETTING_TYPE",
        f"Setting '{name}' of block '{block_id}' expects {expected}, got {type_name(value)}",
        f"Provide {'an' if expected[0] in 'aeiou' else 'a'} {expected} value",
        name,
    )


def _setting_finding(problem: ValueProblem, name: str, block_id: str) -> FieldFinding:
    """A number-rule problem of a setting or of one of its entries."""
    code = "INVALID_SETTING_TYPE" if problem.problem == "type" else "SETTING_TOO_MANY_DIGITS"
    return FieldFinding(
        code, problem.describe(f"Setting '{name}' of block '{block_id}'"), problem.fix, name
    )


def _digit_cap_finding(
    name: str, value: Any, declared: Sequence[str], block_id: str
) -> FieldFinding | None:
    """A number of a declared number type with more digits than that type allows."""
    for item in declared:
        if item not in NUMBER_TYPES:
            continue
        problem = number_value_problem(value, cast(NumberType, item))
        if problem is not None and problem.problem != "type":
            return _setting_finding(problem, name, block_id)
    return None


def _entries_kind(declared: Sequence[str], value: Any) -> str | None:
    """The typed-entry shape a setting's literal holds: a list, a table or a map."""
    if isinstance(value, list):
        return "array" if "array" in declared else None
    if isinstance(value, dict):
        return next((kind for kind in ("table", "map") if kind in declared), None)
    return None


def _literal_entries(name: str, value: Any, sources: Collection[str]) -> Any:
    """A list or map whose Expression and Template entries read as null, which fits any type."""
    if isinstance(value, list):
        return [None if f"{name}.{index}" in sources else item for index, item in enumerate(value)]
    return {key: None if f"{name}.{key}" in sources else item for key, item in value.items()}


def _entry_finding(
    name: str,
    value: Any,
    declared: Sequence[str],
    *,
    block_id: str,
    element_types: Any,
    sources: Collection[str],
) -> FieldFinding | None:
    """The first typed list item, map value or table cell of a setting that breaks the rule."""
    kind = _entries_kind(declared, value)
    if kind is None:
        return None
    problem = declared_value_problem(_literal_entries(name, value, sources), kind, element_types)
    return None if problem is None else _setting_finding(problem, name, block_id)


def _element_type_map(element_types: Any) -> Mapping[str, Any]:
    """A Block's element types by setting name; any other shape holds none."""
    return element_types if isinstance(element_types, Mapping) else {}


MULTIPART_PART_FIX = "Write each part as {kind: text, name, value} or {kind: file, name, source}"
_PART_KEYS = {"text": ("kind", "name", "value"), "file": ("kind", "name", "source")}


def _is_missing(part: Mapping[str, Any], key: str) -> bool:
    """An absent or empty name or file source counts as missing."""
    return part.get(key) in (None, "")


def multipart_part_problem(index: int, part: Any, *, literal_value: bool = True) -> str | None:
    """The parts editor's message for one multipart part, counted from 0 (REQ-5.2.7.3).

    ``literal_value`` holds a text value to a string or null, as a save does; a run reads
    the value an expression resolved to, which may be any type.
    """
    problem = _part_problem(part, literal_value)
    return None if problem is None else f"Part #{index}: {problem}"


def _part_problem(part: Any, literal_value: bool) -> str | None:
    """What is wrong with one part's shape, kind or keys, without the part label."""
    if not isinstance(part, Mapping):
        return "must be an object"
    kind = part.get("kind")
    if kind not in _PART_KEYS:
        return 'kind must be "text" or "file"'
    unknown = next((key for key in part if key not in _PART_KEYS[kind]), None)
    if unknown is not None:
        return f'unknown key "{unknown}"'
    string_keys = ("name", "source") if kind == "file" else ("name",)
    not_string = next(
        (
            key
            for key in string_keys
            if part.get(key) is not None and not isinstance(part[key], str)
        ),
        None,
    )
    if not_string is not None:
        return f'"{not_string}" must be a string'
    if kind == "text":
        return _text_part_problem(part, literal_value)
    if _is_missing(part, "name") or _is_missing(part, "source"):
        return 'file parts need "name" and "source"'
    return None


def _text_part_problem(part: Mapping[str, Any], literal_value: bool) -> str | None:
    """What is wrong with a text part's value or missing keys, without the part label."""
    value = part.get("value")
    if literal_value and not (value is None or isinstance(value, str)):
        return '"value" must be a quoted string or a {{ expression }}'
    if _is_missing(part, "name") or "value" not in part:
        return 'text parts need "name" and "value"'
    return None


def _multipart_part_findings(
    field: Any, name: str, value: Any, sources: Collection[str]
) -> list[FieldFinding]:
    """One finding per bad part of a multipart parts setting, at the part it names."""
    if not get_param_attr(field, "multipart_parts", False) or not isinstance(value, list):
        return []
    findings: list[FieldFinding] = []
    for index, part in enumerate(value):
        problem = None if f"{name}.{index}" in sources else multipart_part_problem(index, part)
        if problem is not None:
            findings.append(
                FieldFinding(
                    "INVALID_MULTIPART_PART", problem, MULTIPART_PART_FIX, f"{name}[{index}]"
                )
            )
    return findings


def check_field_value(
    field: Any,
    name: str,
    value: Any,
    *,
    block_id: str,
    element_types: Any = None,
    entry_sources: Collection[str] = (),
) -> list[FieldFinding]:
    """Type, allowed values, bounds and typed entries of one literal value."""
    if value is None:
        return _null_findings(field, name, block_id)
    if _is_skipped(field, value):
        return []
    declared = _declared_types(field)
    if (
        declared
        and not get_param_attr(field, "accepts_any_type", False)
        and not any(_fits(item, value) for item in declared)
    ):
        too_many_digits = _digit_cap_finding(name, value, declared, block_id)
        if too_many_digits is not None:
            return [too_many_digits]
        return [setting_type_finding(name, block_id, " or ".join(declared), value)]
    findings: list[FieldFinding] = []
    not_allowed = _allowed_value_finding(field, name, value, declared, block_id)
    if not_allowed is not None:
        findings.append(not_allowed)
    findings.extend(_bound_findings(field, name, value, declared, block_id))
    findings.extend(_multipart_part_findings(field, name, value, entry_sources))
    if not findings:
        entry = _entry_finding(
            name,
            value,
            declared,
            block_id=block_id,
            element_types=element_types,
            sources=entry_sources,
        )
        findings.extend([] if entry is None else [entry])
    return findings


def _required_finding(
    field: Any,
    name: str,
    values: Mapping[str, Any],
    fields: Sequence[Any],
    expression_fields: Collection[str],
) -> FieldFinding | None:
    if not is_param_required(field, values, fields):
        return None
    value = values.get(name)
    if value is None and name in values and get_param_attr(field, "accepts_null", False):
        # A stored null is the value of a field that takes null (REQ-3.1.3.21).
        return None
    is_expression = name in expression_fields
    unset = value is None or (is_expression and is_blank_expression(value))
    if unset and get_param_attr(field, "default") is not None:
        return None
    if value is None and name in values and get_param_attr(field, "secret"):
        # An owed secret: the Block names the null when it runs (REQ-3.1.3.21, REQ-4.5.19).
        return None
    if value is None:
        return FieldFinding(
            "REQUIRED_PARAM_MISSING", f"Required parameter '{name}' is missing", None, name
        )
    declared = ["string"] if is_expression else _declared_types(field)
    if _is_empty(value, declared):
        return FieldFinding(
            "REQUIRED_PARAM_EMPTY", f"Required parameter '{name}' is empty", None, name
        )
    return None


def _entry_slots(name: str, value: Any) -> Iterator[tuple[str, Any, str]]:
    """Each map value or list row of a field, nested ones included: its flag key, text and name."""
    if isinstance(value, dict):
        for key, entry in value.items():
            yield f"{name}.{key}", entry, f"'{key}' in '{name}'"
            yield from _nested_slots(f"{name}.{key}", entry)
    elif isinstance(value, list):
        for index, item in enumerate(value):
            is_row = isinstance(item, dict)
            key = f"{name}.{index}.value" if is_row else f"{name}.{index}"
            yield key, item.get("value") if is_row else item, f"Row {index + 1} in '{name}'"


def _nested_slots(name: str, value: Any) -> Iterator[tuple[str, Any, str]]:
    """The entries of a list or map held by a map value (a Variable Setter row)."""
    if isinstance(value, dict):
        for key, entry in value.items():
            yield f"{name}.{key}", entry, f"'{key}' in '{name}'"
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield f"{name}.{index}", item, f"Row {index + 1} in '{name}'"


def _blank_entry_findings(
    name: str, value: Any, expression_fields: Collection[str]
) -> Iterator[FieldFinding]:
    """A blank {x} map value or list row has no default to fall back on (FIELD-6)."""
    for key, text, named in _entry_slots(name, value):
        if key in expression_fields and is_blank_expression(text):
            yield FieldFinding("REQUIRED_PARAM_EMPTY", f"{named} is required", None, key)


def required_findings(
    fields: Sequence[Any], values: Mapping[str, Any], *, expression_fields: Collection[str]
) -> list[FieldFinding]:
    """The required rule alone: a required field with no value, or an empty one."""
    findings: list[FieldFinding] = []
    for field in fields:
        name = str(get_param_attr(field, "name", ""))
        found = _required_finding(field, name, values, fields, expression_fields)
        if found is not None:
            findings.append(found)
    return findings


def unknown_field_findings(
    fields: Sequence[Any], names: Iterable[Any], *, block_id: str
) -> list[FieldFinding]:
    """One finding per given name the Block does not declare."""
    declared_names = [str(get_param_attr(field, "name", "")) for field in fields]
    valid = ", ".join(sorted(declared_names))
    return [
        FieldFinding(
            "UNKNOWN_SETTING",
            f"Block '{block_id}' has no setting '{name}'",
            f"Valid settings: {valid}",
            str(name),
        )
        for name in names
        if str(name) not in declared_names
    ]


def _is_literal(
    name: str,
    values: Mapping[str, Any],
    expression_fields: Collection[str],
    template_fields: Collection[str],
) -> bool:
    """A set field that is neither an Expression nor a Template."""
    return name in values and name not in expression_fields and name not in template_fields


def name_rule_refusal(rule: Mapping[str, Any], item: Any) -> str | None:
    """The rule's message for a name, or None: full ASCII pattern, prefixes, then reserved names."""
    if not (isinstance(item, str) and re.fullmatch(rule["pattern"], item, re.ASCII)):
        message = rule["message"]
    else:
        blocked = rule.get("blocked_prefixes", ())
        message = next((b["message"] for b in blocked if item.startswith(b["prefix"])), None)
        if message is None and item in rule.get("reserved_names", ()):
            message = rule["reserved_message"]
    return None if message is None else message.replace("{name}", str(item))


def name_rule_refusals(rule: Mapping[str, Any], items: Iterable[Any]) -> Iterator[str]:
    """Each refusal of the rule over the names, once each; some rules also refuse a repeat."""
    seen: set[str] = set()
    reported: set[str] = set()
    for item in items:
        message = name_rule_refusal(rule, item)
        if message is None:
            if item in seen and "repeated_message" in rule:
                message = rule["repeated_message"].replace("{name}", item)
            seen.add(item)
        if message is not None and message not in reported:
            reported.add(message)
            yield message


def _name_findings(field: Any, name: str, value: Any) -> Iterator[FieldFinding]:
    """Each map key or list item the field's name rule refuses."""
    rule = get_param_attr(field, "name_rule")
    if rule is None or not isinstance(value, dict | list):
        return
    for message in name_rule_refusals(rule, value):
        yield FieldFinding("INVALID_NAME", message, None, name)


def _place_value(
    fields_by_name: Mapping[str, Any], values: Mapping[str, Any], place: str
) -> tuple[bool, Any, Any]:
    """Whether an element-type place names a setting or a map entry, its value and its field."""
    if place in fields_by_name:
        return True, values.get(place), fields_by_name[place]
    setting, _, key = place.partition(".")
    holder = values.get(setting)
    if isinstance(holder, Mapping) and key in holder:
        return True, holder[key], None
    return False, None, None


def _element_kind(field: Any, value: Any) -> str | None:
    """The shape types at a place: the literal's own, else the setting's one array or map type."""
    if isinstance(value, list):
        return "array"
    if isinstance(value, dict):
        return "map"
    if field is None:
        return None
    kinds = [item for item in _declared_types(field) if item in ("array", "map")]
    return kinds[0] if len(kinds) == 1 else None


def _is_sealed(value: Any) -> bool:
    return is_secret_envelope(value) or value == MASK_PLACEHOLDER


def _element_type_findings(
    fields: Sequence[Any],
    values: Mapping[str, Any],
    element_types: Any,
    *,
    block_id: str,
    sources: Collection[str],
) -> Iterator[FieldFinding]:
    """Each place of the element-type record that names a type outside the six (REQ-3.1.3.19)."""
    fields_by_name = {str(get_param_attr(field, "name", "")): field for field in fields}
    for place, types in _element_type_map(element_types).items():
        if place in sources or place.partition(".")[0] in sources or _is_sealed(types):
            continue
        found, value, field = _place_value(fields_by_name, values, place)
        if not found or _is_sealed(value):
            continue
        problem = element_types_problem(_element_kind(field, value), types)
        if problem is not None:
            message = (
                f"Invalid element types for setting '{place}' of block '{block_id}': {problem}"
            )
            yield FieldFinding("INVALID_ELEMENT_TYPES", message, None, place)


def _ceiling_finding(
    field: Any,
    fields_by_name: Mapping[str, Any],
    values: Mapping[str, Any],
    *,
    block_id: str,
    sources: Collection[str],
    flagged: Collection[str],
) -> FieldFinding | None:
    """A number above the value of the setting its ``maximum_field`` names (REQ-3.4.2.2)."""
    name = str(get_param_attr(field, "name", ""))
    other = get_param_attr(field, "maximum_field")
    cap_field = fields_by_name.get(str(other))
    if cap_field is None or values.get(name) is None or {name, other} & {*sources, *flagged}:
        return None
    shown_when = get_param_attr(field, "show_when")
    if shown_when is not None and (
        get_param_attr(shown_when, "field") in sources
        or not is_conditionally_required(shown_when, values, list(fields_by_name.values()))
    ):
        return None
    cap_value = values.get(other)
    if cap_value is None:
        cap_value = get_param_attr(cap_field, "default")
    cap = None if cap_value is None else _exact_number(cap_value, _declared_types(cap_field))
    value = values[name]
    exact = _exact_number(value, _declared_types(field))
    if cap is None or exact is None or exact <= cap:
        return None
    limit = plain_number_text(cap)
    shown = value if isinstance(value, str) else plain_number_text(value)
    return FieldFinding(
        "SETTING_ABOVE_MAXIMUM",
        f"Setting '{name}' of block '{block_id}' must be at most the value of setting "
        f"'{other}' ({limit}), got {shown}",
        f"Provide a value of at most {limit}",
        name,
    )


def _ceiling_findings(
    fields: Sequence[Any],
    values: Mapping[str, Any],
    *,
    block_id: str,
    sources: Collection[str],
    flagged: Collection[str],
) -> Iterator[FieldFinding]:
    """Each ceiling breach; a field or cap with its own finding shows only that finding."""
    fields_by_name = {str(get_param_attr(field, "name", "")): field for field in fields}
    for field in fields:
        if get_param_attr(field, "maximum_field") is None:
            continue
        found = _ceiling_finding(
            field, fields_by_name, values, block_id=block_id, sources=sources, flagged=flagged
        )
        if found is not None:
            yield found


def check_block_fields(
    fields: Sequence[Any],
    values: Mapping[str, Any],
    *,
    block_id: str,
    expression_fields: Collection[str],
    template_fields: Collection[str],
    check_required: bool,
    element_types: Any = None,
) -> list[FieldFinding]:
    """Every field problem of one Block's stored values against its declared fields."""
    findings: list[FieldFinding] = [
        both_marks_finding(
            f"Setting '{place}' of block '{block_id}'", str(place), "INVALID_SETTING_VALUE"
        )
        for place in sorted(set(expression_fields) & set(template_fields), key=str)
    ]
    declared_names: list[str] = []
    types = _element_type_map(element_types)
    sources = {*expression_fields, *template_fields}
    for field in fields:
        name = str(get_param_attr(field, "name", ""))
        declared_names.append(name)
        required = (
            _required_finding(field, name, values, fields, expression_fields)
            if check_required
            else None
        )
        if required is not None:
            findings.append(required)
            continue
        if _is_literal(name, values, expression_fields, template_fields):
            findings.extend(
                check_field_value(
                    field,
                    name,
                    values[name],
                    block_id=block_id,
                    element_types=types.get(name),
                    entry_sources=sources,
                )
            )
            findings.extend(_name_findings(field, name, values[name]))
    findings.extend(
        _ceiling_findings(
            fields,
            values,
            block_id=block_id,
            sources=sources,
            flagged={finding.field for finding in findings},
        )
    )
    findings.extend(unknown_field_findings(fields, values, block_id=block_id))
    for name in declared_names:
        findings.extend(_blank_entry_findings(name, values.get(name), expression_fields))
    findings.extend(
        _element_type_findings(fields, values, types, block_id=block_id, sources=sources)
    )
    return findings


def _sources_kept(name: str, written: Any, given: Any, sources: Collection[str]) -> Any:
    """Written entries, each Expression or Template entry kept as given."""
    if isinstance(written, list):
        return [
            given[index] if f"{name}.{index}" in sources else item
            for index, item in enumerate(written)
        ]
    return {
        key: given[key] if f"{name}.{key}" in sources else item for key, item in written.items()
    }


def block_value_numbers(
    fields: Sequence[Any],
    values: Mapping[str, Any],
    *,
    expression_fields: Collection[str],
    template_fields: Collection[str],
    element_types: Any,
    form: NumberForm,
) -> dict[str, Any]:
    """A Block's values with each number ``check_block_fields`` reads written by ``form``."""
    written = dict(values)
    types = _element_type_map(element_types)
    sources = {*expression_fields, *template_fields}
    for field in fields:
        name = str(get_param_attr(field, "name", ""))
        if not _is_literal(name, values, expression_fields, template_fields):
            continue
        given = values[name]
        declared = _declared_types(field)
        kind = _entries_kind(declared, given)
        written[name] = (
            form(given, declared)
            if kind is None
            else _sources_kept(
                name, typed_value_numbers(given, kind, types.get(name), form), given, sources
            )
        )
    return written
