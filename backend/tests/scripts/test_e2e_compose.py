"""Tests for the caps and health checks of tests/e2e/services/compose.yaml."""

from typing import Any

import pytest
import yaml

from tests.scripts.script_support import CLONE

COMPOSE = CLONE / "tests" / "e2e" / "services" / "compose.yaml"
UNITS = {"m": 1024**2, "g": 1024**3}
OPENSEARCH_LIMIT = "1536m"
LIMITS = {
    "mssql": "2g",
    "oracle": "3g",
    "kwok": "1g",
    "kwok-internal": "1g",
    "mariadb": "768m",
    "postgres": "512m",
    "sshd": "1g",
    "sshd-no-sftp": "512m",
    "sshd-no-fwd": "512m",
    "sshd-banner": "512m",
    "sshd-badpy": "512m",
    "sshd-noexec": "512m",
    "sshd-nossl": "512m",
    "sshd-oldglibc": "512m",
    "nested-sshd": "512m",
    "http-target": "512m",
    "http-echo": "512m",
    "tls-lab": "512m",
    "http-proxy": "512m",
    "http-proxy-auth": "512m",
    "k8s-gateway": "512m",
    "k8s-stub": "512m",
    "netcat-target": "512m",
    "netcat-echo": "512m",
    "opensearch-gateway": "512m",
    "oci-registry": "512m",
}
# Service -> (timeout, retries, start_period); every other one has PLAIN.
PLAIN = ("3s", 20, "2s")
TIMES = {
    "kwok": ("5s", 20, "5s"),
    "kwok-internal": ("5s", 20, "5s"),
    "k8s-gateway": ("5s", 20, "2s"),
    "postgres": ("5s", 30, "5s"),
    "mariadb": ("5s", 30, "5s"),
    "oracle": ("10s", 30, "20s"),
    "mssql": ("10s", 30, "20s"),
    "opensearch": ("5s", 30, "5s"),
    "opensearch-gateway": ("5s", 20, "2s"),
}
ALL = [*LIMITS, "opensearch"]


def services() -> dict[str, dict[str, Any]]:
    return dict(yaml.safe_load(COMPOSE.read_text(encoding="utf-8"))["services"])


def size(text: object) -> int:
    """The bytes of a compose size, or 0 when there is none."""
    value = str(text or "0m")
    return int(value[:-1]) * UNITS[value[-1]]


def seconds(text: str) -> int:
    return int(text.removesuffix("s"))


class TestMemory:
    """Each service has a cap of real memory, with no swap above it."""

    def test_every_service_of_the_stack_has_its_row_here(self) -> None:
        assert sorted(services()) == sorted(ALL)

    @pytest.mark.parametrize("name", LIMITS)
    def test_the_service_has_its_cap_and_an_equal_swap_limit(self, name: str) -> None:
        service = services()[name]

        assert size(service.get("mem_limit")) == size(LIMITS[name])
        assert service.get("memswap_limit") == service.get("mem_limit")

    def test_sql_server_is_told_a_limit_below_its_cap(self) -> None:
        service = services()["mssql"]

        limit = int(service.get("environment", {}).get("MSSQL_MEMORY_LIMIT_MB", "0"))
        assert 0 < limit < size(LIMITS["mssql"]) // UNITS["m"]
        assert size(service.get("mem_limit")) == size(LIMITS["mssql"])

    def test_oracle_has_no_setting_of_its_own(self) -> None:
        assert "environment" not in services()["oracle"]

    def test_opensearch_keeps_its_settings(self) -> None:
        service = services()["opensearch"]

        assert service["mem_limit"] == OPENSEARCH_LIMIT
        assert service["memswap_limit"] == OPENSEARCH_LIMIT
        assert service["environment"] == {"MALLOC_ARENA_MAX": "2"}


class TestHealthChecks:
    """The periodic health checks of the whole stack cost at most one check a second."""

    @pytest.mark.parametrize("name", ALL)
    def test_the_service_is_checked_each_30_seconds(self, name: str) -> None:
        assert services()[name]["healthcheck"]["interval"] == "30s"

    def test_the_stack_runs_at_most_one_check_a_second(self) -> None:
        intervals = [seconds(one["healthcheck"]["interval"]) for one in services().values()]

        assert sum(1 / interval for interval in intervals) <= 1

    @pytest.mark.parametrize("name", ALL)
    def test_the_other_times_of_the_check_stay(self, name: str) -> None:
        check = services()[name]["healthcheck"]

        found = (check["timeout"], check["retries"], check["start_period"])
        assert found == TIMES.get(name, PLAIN)
