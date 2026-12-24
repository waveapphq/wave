"""Finds the functions of a package that call themselves, alone or in a circle.

A reference counts by what its name points to, so an import under another name, a method
of ``self`` and a function handed on are found, and an equal name elsewhere is not.
"""

import ast
from collections.abc import Iterator
from pathlib import Path

_FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)
_Function = ast.FunctionDef | ast.AsyncFunctionDef


class _Class:
    def __init__(self, module: str, bases: list[str]) -> None:
        self.module = module
        self.bases = bases
        self.methods: dict[str, str] = {}


class _Package:
    """Every module, class and function of a package, and what each name in a module points to."""

    def __init__(self, root: Path) -> None:
        self.names: dict[str, dict[str, str]] = {}
        self.classes: dict[str, _Class] = {}
        self.functions: dict[str, tuple[str, str | None, _Function]] = {}
        for path in sorted(root.rglob("*.py")):
            parts = list(path.relative_to(root.parent).with_suffix("").parts)
            is_package = parts[-1] == "__init__"
            module = ".".join(parts[:-1] if is_package else parts)
            tree = ast.parse(path.read_text(encoding="utf-8"))
            self.names[module] = dict(_imports(tree, module, is_package))
            self._collect(tree, module)

    def _collect(self, tree: ast.Module, module: str) -> None:
        waiting: list[tuple[list[ast.stmt], str, str | None]] = [(tree.body, module, None)]
        while waiting:
            body, prefix, owner = waiting.pop()
            names = self.classes[owner].methods if owner else self.names[module]
            for node in body:
                if isinstance(node, _FUNCTIONS):
                    names[node.name] = f"{prefix}.{node.name}"
                    self.functions[f"{prefix}.{node.name}"] = (module, owner, node)
                elif isinstance(node, ast.ClassDef):
                    name = f"{prefix}.{node.name}"
                    names[node.name] = name
                    bases = [base.id for base in node.bases if isinstance(base, ast.Name)]
                    self.classes[name] = _Class(module, bases)
                    waiting.append((node.body, name, name))
                elif isinstance(node, ast.If | ast.Try):
                    waiting.append((node.body, prefix, owner))
                    waiting.append((node.orelse, prefix, owner))

    def target(self, name: str) -> str:
        """The function, class or module a dotted name stands for, through every import."""
        seen: set[str] = set()
        while name not in self.functions and name not in self.classes and name not in seen:
            seen.add(name)
            module, _, last = name.rpartition(".")
            name = self.names.get(module, {}).get(last, name)
        return name

    def method(self, class_name: str, name: str) -> str | None:
        """The method an instance of the class runs, its bases in this package included."""
        waiting, seen = [class_name], set()
        while waiting:
            current = waiting.pop(0)
            found = self.classes.get(current)
            if found is None or current in seen:
                continue
            seen.add(current)
            if name in found.methods:
                return found.methods[name]
            waiting += [self.target(self.names[found.module].get(base, "")) for base in found.bases]
        return None


def _imports(tree: ast.Module, module: str, is_package: bool) -> Iterator[tuple[str, str]]:
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            source = node.module or ""
            if node.level:
                parents = module.split(".") if is_package else module.split(".")[:-1]
                parents = parents[: len(parents) - (node.level - 1)]
                source = ".".join([*parents, *([source] if source else [])])
            for alias in node.names:
                yield alias.asname or alias.name, f"{source}.{alias.name}"
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.asname:
                    yield alias.asname, alias.name


def _own_nodes(function: _Function) -> tuple[list[ast.AST], list[_Function]]:
    """What the function's body holds, and the functions made inside it, kept apart."""
    own: list[ast.AST] = []
    inner: list[_Function] = []
    waiting: list[ast.AST] = list(function.body)
    while waiting:
        node = waiting.pop()
        if isinstance(node, _FUNCTIONS):
            inner.append(node)
        else:
            own.append(node)
            waiting.extend(ast.iter_child_nodes(node))
    return own, inner


def _hidden_names(function: _Function, own: list[ast.AST]) -> set[str]:
    """The names a parameter or an assignment of the function takes over."""
    arguments = function.args
    names = {arg.arg for arg in [*arguments.posonlyargs, *arguments.args, *arguments.kwonlyargs]}
    return names | {
        node.id for node in own if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store)
    }


def _reference(
    package: _Package, node: ast.AST, names: dict[str, str], hidden: set[str], owner: str | None
) -> str | None:
    """The function a name or an attribute points to, or None."""
    found: str | None = None
    if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load) and node.id not in hidden:
        found = package.target(names.get(node.id, ""))
    elif isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
        holder = node.value.id
        if holder in ("self", "cls") and owner:
            found = package.method(owner, node.attr)
        elif holder not in hidden:
            place = package.target(names.get(holder, ""))
            if place in package.classes:
                found = package.method(place, node.attr)
            elif place in package.names:
                found = package.target(f"{place}.{node.attr}")
    if found in package.classes:
        found = package.method(found, "__init__")
    return found


def _references(package: _Package) -> dict[str, set[str]]:
    """Every function with the functions of the package its own body refers to."""
    edges: dict[str, set[str]] = {}
    waiting = [
        (name, node, owner, package.names[module])
        for name, (module, owner, node) in package.functions.items()
    ]
    while waiting:
        name, function, owner, outer = waiting.pop()
        own, inner = _own_nodes(function)
        names = {**outer, **{node.name: f"{name}.{node.name}" for node in inner}}
        for node in inner:
            package.functions[f"{name}.{node.name}"] = ("", owner, node)
            waiting.append((f"{name}.{node.name}", node, owner, names))
        hidden = _hidden_names(function, own)
        found = {_reference(package, node, names, hidden, owner) for node in own}
        edges[name] = {target for target in found if target is not None}
    known = edges.keys()
    return {name: targets & known for name, targets in edges.items()}


def _reachable(start: str, edges: dict[str, set[str]]) -> set[str]:
    reached: set[str] = set()
    waiting = [*edges[start]]
    while waiting:
        name = waiting.pop()
        if name not in reached:
            reached.add(name)
            waiting.extend(edges[name])
    return reached


def recursion_in(root: Path) -> set[frozenset[str]]:
    """Each function that calls itself, and each circle of functions, as a set of dotted names."""
    edges = _references(_Package(root))
    reached = {name: _reachable(name, edges) for name in edges}
    circles = {
        frozenset(other for other in reached[name] if name in reached[other]) | {name}
        for name in edges
        if name in reached[name]
    }
    return circles
