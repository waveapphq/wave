"""Helm Path on the WAVE host: the home shorthand and a missing home (REQ-3.4.3.12, HELM-1)."""

import re
from pathlib import Path
from typing import Any

import pytest

from tests.connectivity.helm._helm_fixtures import CHART, helm_failed, helm_params
from tests.plugins.helm._helm_plugin_cases import execute_verb
from tests.plugins.home_support import NO_HOME_KINDS, home_is, no_home_message, take_home_away
from wavecore.plugins.helm_install import HelmInstallPlugin
from wavecore.plugins.helm_rollback import HelmRollbackPlugin
from wavecore.plugins.helm_status import HelmStatusPlugin
from wavecore.plugins.helm_test import HelmTestPlugin
from wavecore.plugins.helm_uninstall import HelmUninstallPlugin
from wavecore.plugins.helm_upgrade import HelmUpgradePlugin

# Each Helm block, the verb it runs, and the rows its sheet needs beyond the session and release.
BLOCKS: list[tuple[type[Any], str, dict[str, Any]]] = [
    (HelmInstallPlugin, "install", {"chart": CHART}),
    (HelmUpgradePlugin, "upgrade", {"chart": CHART}),
    (HelmStatusPlugin, "status", {}),
    (HelmRollbackPlugin, "rollback", {}),
    (HelmUninstallPlugin, "uninstall", {}),
    (HelmTestPlugin, "test", {}),
]
BLOCK_IDS = [verb for _plugin, verb, _rows in BLOCKS]


def _refusals() -> list[Any]:
    """helm refusing every call the block makes, so only the executable it ran matters."""
    return [helm_failed("Error: release: not found") for _ in range(3)]


def exact(message: str) -> str:
    return f"^{re.escape(message)}$"


class TestTheHomeShorthand:
    """`~/x` names the helm executable in the WAVE account's home folder."""

    @pytest.mark.parametrize(("plugin", "verb", "rows"), BLOCKS, ids=BLOCK_IDS)
    async def test_helm_runs_from_the_home_folder(
        self,
        server_home: Path,
        monkeypatch: pytest.MonkeyPatch,
        plugin: type[Any],
        verb: str,
        rows: dict[str, Any],
    ) -> None:
        home_is(monkeypatch, server_home)
        params = helm_params(helm_path="~/bin/helm", on_error="record", **rows)

        _outputs, fake = await execute_verb(plugin(), verb, params, _refusals())

        assert fake.calls[0].helm_path == str(server_home / "bin" / "helm")

    async def test_a_bare_name_is_left_for_the_path_lookup(
        self, server_home: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        home_is(monkeypatch, server_home)
        params = helm_params(helm_path="helm3", on_error="record")

        _outputs, fake = await execute_verb(HelmStatusPlugin(), "status", params, _refusals())

        assert fake.calls[0].helm_path == "helm3"


class TestNoHomeFolder:
    """A Helm Path that needs the home folder fails by name before helm runs."""

    @pytest.mark.parametrize("kind", NO_HOME_KINDS)
    @pytest.mark.parametrize("helm_path", ["bin/helm", "~/bin/helm"])
    @pytest.mark.parametrize(("plugin", "verb", "rows"), BLOCKS, ids=BLOCK_IDS)
    async def test_the_block_fails_by_name_and_runs_nothing(
        self,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
        plugin: type[Any],
        verb: str,
        rows: dict[str, Any],
        helm_path: str,
        kind: str,
    ) -> None:
        monkeypatch.chdir(tmp_path)
        take_home_away(monkeypatch, tmp_path, kind)
        params = helm_params(helm_path=helm_path, **rows)
        block = plugin()

        with pytest.raises(Exception, match=exact(no_home_message(helm_path))):
            await execute_verb(block, verb, params, [])
