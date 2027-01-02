"""
Block dependency specification and resolution subpackage (REQ-3.1.2.3).

Re-exports all public names from the dependencies module.
"""

from wavecore.core.dependencies.dependencies import (
    SEMVER_RE,
    CircularDependencyError,
    CompatibilityValidator,
    ComponentRegistry,
    DependencyGraph,
    DependencyInjector,
    DependencyManager,
    DependencyResolutionError,
    DependencyResolver,
    ImpactAnalyzer,
    InterfaceCompatibilityError,
    SemanticVersion,
    UpgradeImpact,
    VersionResolver,
)

__all__ = [
    "SEMVER_RE",
    "CircularDependencyError",
    "CompatibilityValidator",
    "ComponentRegistry",
    "DependencyGraph",
    "DependencyInjector",
    "DependencyManager",
    "DependencyResolutionError",
    "DependencyResolver",
    "ImpactAnalyzer",
    "InterfaceCompatibilityError",
    "SemanticVersion",
    "UpgradeImpact",
    "VersionResolver",
]
