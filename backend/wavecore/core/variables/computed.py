"""Expression variables: their free names, syntax check and secret reads (REQ-3.1.3.13)."""

import ast
from collections.abc import Mapping
from functools import lru_cache
from typing import Any


@lru_cache(maxsize=1)
def _provided_names() -> frozenset[str]:
    """The names the run's expression sandbox provides, so none reads as a variable."""
    from wavecore.core.expressions.security import SAFE_BUILTINS

    return frozenset(SAFE_BUILTINS)


def extract_expression_names(expression: str) -> set[str]:
    """Extract the free variable names of a Python expression.

    Names bound by a comprehension or a lambda are local to it, never
    references, so the shared scope-aware collector does the walking.
    """
    return set(expression_names_in_order(expression))


def expression_names_in_order(expression: str) -> list[str]:
    """The free variable names of a Python expression, in order of first use."""
    from wavecore.core.expressions.validator import NameCollector

    try:
        tree = ast.parse(expression, mode="eval")
    except SyntaxError:
        return []
    collector = NameCollector()
    collector.visit(tree)
    provided = _provided_names()
    return [name for name in collector.names_in_order if name not in provided]


def expression_problem(expression: str) -> str | None:
    """The first error the expression check gives, as every save states it (REQ-5.2.4.7)."""
    from wavecore.core.expressions.validator import validate_expression

    errors = [issue for issue in validate_expression(expression).issues if issue.type == "error"]
    return f"Expression is not valid: {errors[0].message}" if errors else None


def declared_expression(declaration: Any) -> str | None:
    """The source of an expression variable's declaration, or None for any other kind."""
    if not isinstance(declaration, Mapping) or not declaration.get("isExpression"):
        return None
    source = declaration.get("value")
    return None if source is None else str(source)


def secret_reads(variables: Mapping[str, Any]) -> dict[str, list[str]]:
    """Each expression variable not marked secret, with the secret variables it reads."""
    secrets = {
        str(name)
        for name, declaration in variables.items()
        if isinstance(declaration, Mapping) and declaration.get("secret")
    }
    reads: dict[str, list[str]] = {}
    for name, declaration in variables.items():
        source = declared_expression(declaration)
        if source is None or declaration.get("secret"):
            continue
        read = sorted(extract_expression_names(source) & secrets)
        if read:
            reads[str(name)] = read
    return reads
