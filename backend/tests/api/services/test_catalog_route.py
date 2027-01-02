"""Get Tables and Get fields go through the workbench's live SSH sessions (SQL-12, OS-13).

A Host (Cluster URL host) of 127.0.0.1 or localhost on the Local Port of an SSH Tunnel Open
Block of the test goes through that live tunnel; a Block inside a Remote Execution body goes
through a forward on the remote host's live session; with nothing live the pull fails at once
and names the SSH Blocks still to run (REQ-3.4.1.6, REQ-3.4.1.15).
"""

import time
from collections.abc import Callable, Generator, Iterator
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import asyncssh
import pytest
from fastapi.testclient import TestClient

from tests.api.services._pull_threads import pull_threads_ended
from tests.api.services.opensearch_tools.test_fields_jobs import CLIENT_ARGS, SteppedReads
from tests.connectivity.sql.fakes import FakeConnection
from tests.plugins.sql_client.conftest import PASSWORD, fake_dialect
from wavecore.api.services import catalog_jobs
from wavecore.api.services.opensearch_tools import fields
from wavecore.api.services.sql_tools import catalog
from wavecore.api.services.tests import service as test_service
from wavecore.api.services.workbench import _common as wb_common
from wavecore.connectivity.opensearch import _fields, _rest
from wavecore.connectivity.sql import dialects
from wavecore.core.secrets.registry import SecretRegistry
from wavecore.core.ssh.session_registry import SSHSessionRegistry
from wavecore.plugins._ssh_session import resolve_tunnel

BOUND = 2.0
SQL_PATH = "/sql-tools/catalog"
FIELDS_PATH = "/opensearch-tools/fields"
SQL_LOCAL = 15432
OS_LOCAL = 19200
FAR_SQL_HOST = "db.example"
FAR_OS_HOST = "search.example"
TUNNEL_SESSION = "ssh-1"
REMOTE_SESSION = "rex-ssh"
REMOTE_HOST = "remote.internal"
RUN_BOTH = "Run SSH Session Open and SSH Tunnel Open first, then try again"
RUN_TUNNEL = "Run SSH Tunnel Open first, then try again"
RUN_SESSION = "Run SSH Session Open first, then try again"
SQL_REFUSED_FORWARD = (
    "remote.internal refused port forwarding, so WAVE cannot reach db.private:5432 from it"
)
OS_REFUSED_FORWARD = (
    "remote.internal refused port forwarding, so WAVE cannot reach search.private:9200 from it"
)


def node(node_id: str, element_type: str, values: dict[str, Any], **data: Any) -> dict[str, Any]:
    """A canvas Block as the test stores it."""
    return {
        "id": node_id,
        "type": "workflowNode",
        "position": {"x": 0, "y": 0},
        "data": {
            "label": node_id,
            "elementType": element_type,
            "nodeType": data.pop("node_type", "plugin"),
            "version": "1.0.0",
            "config": {"values": values, "outputBindings": data.pop("outputs", {})},
            "expressionFields": data.pop("expression_fields", []),
            "templateFields": [],
        },
    }


SQL_ROWS: dict[str, Any] = {
    "database_type": "postgresql",
    "host": "127.0.0.1",
    "port": SQL_LOCAL,
    "database": "wave",
    "username": "wave",
    "password": PASSWORD,
    "driver_options": {},
}
REMOTE_SQL_ROWS: dict[str, Any] = {**SQL_ROWS, "host": "db.private", "port": 5432}
OS_ROWS: dict[str, Any] = {"url": f"http://127.0.0.1:{OS_LOCAL}", "index": "filebeat-*"}
REMOTE_OS_ROWS: dict[str, Any] = {"url": "http://search.private:9200", "index": "filebeat-*"}
WORKFLOW = {
    "nodes": [
        node(
            "ssh-open",
            "ssh-session-open",
            {"host": "jump.internal", "username": "wave"},
            outputs={"session_id": "ssh"},
        ),
        node(
            "sql-tunnel",
            "ssh-tunnel-open",
            {
                "session_id": "ssh",
                "local_port": SQL_LOCAL,
                "remote_host": "db.internal",
                "remote_port": 5432,
            },
            expression_fields=["session_id"],
        ),
        node(
            "os-tunnel",
            "ssh-tunnel-open",
            {
                "session_id": "ssh",
                "local_port": OS_LOCAL,
                "remote_host": "search.internal",
                "remote_port": 9200,
            },
            expression_fields=["session_id"],
        ),
        node("sql", "sql-client", {**SQL_ROWS, "sql": "SELECT 1"}),
        node("search", "opensearch", OS_ROWS),
        node("rex", "remote-execution", {"session_id": REMOTE_SESSION}),
        node("sql-remote", "sql-client", {**REMOTE_SQL_ROWS, "sql": "SELECT 1"}),
        node("search-remote", "opensearch", REMOTE_OS_ROWS),
    ],
    "edges": [
        {"id": "e1", "source": "start-node", "target": "ssh-open"},
        {"id": "e2", "source": "ssh-open", "target": "sql-tunnel"},
        {"id": "e3", "source": "sql-tunnel", "target": "os-tunnel"},
        {"id": "e4", "source": "os-tunnel", "target": "sql"},
        {"id": "e5", "source": "sql", "target": "search"},
        {"id": "e6", "source": "search", "target": "rex"},
        {"id": "e7", "source": "rex", "target": "sql-remote", "sourceHandle": "body"},
        {"id": "e8", "source": "sql-remote", "target": "search-remote"},
    ],
}


def ssh_connection(refuses_forwarding: bool = False) -> MagicMock:
    """A live SSH connection; its channels open, or the server refuses to forward."""
    connection = MagicMock(name="ssh-connection")
    connection.is_closed = MagicMock(return_value=False)
    if refuses_forwarding:
        refusal = asyncssh.ChannelOpenError(asyncssh.OPEN_ADMINISTRATIVELY_PROHIBITED, "prohibited")
        connection.open_connection = AsyncMock(side_effect=refusal)
    else:
        connection.open_connection = AsyncMock(return_value=(MagicMock(), MagicMock()))
    return connection


def live_registry(
    *, tunnels: bool = False, remote: bool = False, refuses_forwarding: bool = False
) -> SSHSessionRegistry:
    """The workbench's live SSH sessions after Run Current of the Blocks named."""
    registry = SSHSessionRegistry()
    registry.register(
        TUNNEL_SESSION, ssh_connection(), None, "jump.internal", None, None, connect_timeout=30
    )
    if tunnels:
        registry.add_tunnel(TUNNEL_SESSION, "t-sql", MagicMock(), SQL_LOCAL, "db.internal:5432")
        registry.add_tunnel(TUNNEL_SESSION, "t-os", MagicMock(), OS_LOCAL, "search.internal:9200")
    if remote:
        registry.register(
            REMOTE_SESSION,
            ssh_connection(refuses_forwarding),
            None,
            REMOTE_HOST,
            None,
            None,
            connect_timeout=30,
        )
    return registry


@pytest.fixture
def client() -> Iterator[TestClient]:
    """A client whose event loop stays up, as the server's does, for the forward a pull holds."""
    from wavecore.api.app import app

    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def jobs(monkeypatch: pytest.MonkeyPatch) -> Generator[None, None, None]:
    monkeypatch.setattr(catalog_jobs, "_JOBS", {})
    monkeypatch.setattr(catalog_jobs, "_BY_KEY", {})
    with pull_threads_ended():
        yield


@pytest.fixture
def test_id() -> str:
    test = {
        "name": "Pull Through SSH",
        "variables": {"ssh": {"type": "string", "value": ""}},
        "workflow": WORKFLOW,
    }
    return str(test_service.create_test(test)["id"])


@pytest.fixture
def workbench(monkeypatch: pytest.MonkeyPatch, test_id: str) -> Callable[..., None]:
    """Leave a finished workbench session holding the given live SSH sessions."""
    monkeypatch.setattr(wb_common, "_workbench_sessions", {})
    monkeypatch.setattr(wb_common, "_user_active_session", {})

    def install(
        registry: SSHSessionRegistry,
        *,
        of_test: str | None = None,
        variables: dict[str, Any] | None = None,
    ) -> None:
        session_id = "wb-pull"
        wb_common._workbench_sessions[session_id] = {
            "session_id": session_id,
            "status": "passed",
            "test_id": of_test or test_id,
            "user_id": wb_common.DEFAULT_USER_ID,
            "block_states": {"ssh-open": "passed"},
            "variables": {"ssh": TUNNEL_SESSION} if variables is None else variables,
            "secret_variable_names": [],
            "secret_registry": SecretRegistry(),
            "ssh_session_registry": registry,
            "run_body": WORKFLOW,
        }
        wb_common._user_active_session[wb_common.DEFAULT_USER_ID] = session_id

    return install


@pytest.fixture
def sql_pull(monkeypatch: pytest.MonkeyPatch) -> Any:
    """A fake PostgreSQL dialect that records the rows it is given, and one table to read."""
    fake = fake_dialect("postgresql", FakeConnection())
    monkeypatch.setitem(dialects.DIALECTS, "postgresql", fake)
    monkeypatch.setattr(catalog, "read_catalog", lambda _connection, _type: [])
    return fake


@pytest.fixture
def os_pull(monkeypatch: pytest.MonkeyPatch) -> SteppedReads:
    """Fake index and field reads with a recorded client, both open at once."""
    reads = SteppedReads()
    reads.open()
    for module, raising in ((_fields, True), (fields, False)):
        monkeypatch.setattr(module, "read_indexes", reads.read_indexes, raising=raising)
        monkeypatch.setattr(module, "read_field_list", reads.read_field_list, raising=raising)
    for module, raising in ((_rest, True), (fields, False)):
        monkeypatch.setattr(module, "Client", reads.client, raising=raising)
    return reads


def request(rows: dict[str, Any], test_id: str, block_id: str) -> dict[str, Any]:
    """A pull request of the Block `block_id` of the test."""
    return {
        "connection": rows,
        "expression_fields": [],
        "template_fields": [],
        "profile_bindings": [],
        "environment_id": None,
        "test_id": test_id,
        "block_id": block_id,
    }


def outcome(client: TestClient, path: str, body: dict[str, Any]) -> dict[str, Any]:
    """The pull's settled state: its job's last status, or the start's own refusal."""
    response = client.post(path, json=body)
    if response.status_code >= 400:
        return {"status": "failed", "error": response.json()["error"]["message"]}
    job_id = response.json()["data"]["job_id"]
    deadline = time.monotonic() + BOUND
    answer: dict[str, Any] = client.get(f"{path}/{job_id}").json()["data"]
    while answer["status"] in ("connecting", "reading") and time.monotonic() < deadline:
        time.sleep(0.01)
        answer = client.get(f"{path}/{job_id}").json()["data"]
    return answer


def os_client(reads: SteppedReads) -> dict[str, Any]:
    [settings] = reads.clients
    return {name: settings.get(name) for name in (*CLIENT_ARGS, "server_name", "host_header")}


class TestThroughALiveTunnel:
    """A loopback Host on a tunnel's Local Port goes through the live tunnel, named the far host."""

    def test_get_tables_checks_the_far_host(
        self, client: TestClient, test_id: str, workbench: Any, sql_pull: Any
    ) -> None:
        workbench(live_registry(tunnels=True))

        answer = outcome(client, SQL_PATH, request(SQL_ROWS, test_id, "sql"))

        assert answer["status"] == "done"
        [(rows, _timeout)] = sql_pull.connects
        assert (rows["host"], rows["port"]) == ("127.0.0.1", SQL_LOCAL)
        assert rows["server_name"] == "db.internal"

    def test_get_fields_checks_and_names_the_far_host(
        self, client: TestClient, test_id: str, workbench: Any, os_pull: SteppedReads
    ) -> None:
        workbench(live_registry(tunnels=True))

        answer = outcome(client, FIELDS_PATH, request(OS_ROWS, test_id, "search"))

        assert answer["status"] == "done"
        settings = os_client(os_pull)
        assert (settings["server_name"], settings["host_header"]) == (
            "search.internal",
            "search.internal:9200",
        )

    def test_a_loopback_host_on_a_port_no_tunnel_names_connects_directly(
        self, client: TestClient, test_id: str, workbench: Any, sql_pull: Any
    ) -> None:
        workbench(live_registry())
        rows = {**SQL_ROWS, "port": 5432}

        answer = outcome(client, SQL_PATH, request(rows, test_id, "sql"))

        assert answer["status"] == "done"
        [(dialed, _timeout)] = sql_pull.connects
        assert (dialed["host"], dialed["port"], dialed["server_name"]) == (
            "127.0.0.1",
            5432,
            "127.0.0.1",
        )

    def test_a_block_id_the_test_does_not_hold_connects_directly(
        self, client: TestClient, test_id: str, workbench: Any, sql_pull: Any
    ) -> None:
        workbench(live_registry(tunnels=True))

        answer = outcome(client, SQL_PATH, request(SQL_ROWS, test_id, "not-on-the-canvas"))

        assert answer["status"] == "done"
        [(dialed, _timeout)] = sql_pull.connects
        assert (dialed["host"], dialed["port"], dialed["server_name"]) == (
            "127.0.0.1",
            SQL_LOCAL,
            "127.0.0.1",
        )

    def test_get_tables_on_a_host_that_is_not_loopback_connects_directly_beside_a_live_tunnel(
        self, client: TestClient, test_id: str, workbench: Any, sql_pull: Any
    ) -> None:
        registry = live_registry(tunnels=True)
        workbench(registry)
        assert resolve_tunnel("127.0.0.1", SQL_LOCAL, registry) is not None
        rows = {**SQL_ROWS, "host": FAR_SQL_HOST}

        answer = outcome(client, SQL_PATH, request(rows, test_id, "sql"))

        assert answer["status"] == "done"
        [(dialed, _timeout)] = sql_pull.connects
        assert (dialed["host"], dialed["port"], dialed["server_name"]) == (
            FAR_SQL_HOST,
            SQL_LOCAL,
            FAR_SQL_HOST,
        )

    def test_get_fields_on_a_host_that_is_not_loopback_connects_directly_beside_a_live_tunnel(
        self, client: TestClient, test_id: str, workbench: Any, os_pull: SteppedReads
    ) -> None:
        registry = live_registry(tunnels=True)
        workbench(registry)
        assert resolve_tunnel("127.0.0.1", OS_LOCAL, registry) is not None
        rows = {**OS_ROWS, "url": f"http://{FAR_OS_HOST}:{OS_LOCAL}"}

        answer = outcome(client, FIELDS_PATH, request(rows, test_id, "search"))

        assert answer["status"] == "done"
        [settings] = os_pull.clients
        assert (settings["url"].host, settings["url"].port) == (FAR_OS_HOST, OS_LOCAL)
        assert (settings.get("server_name"), settings.get("host_header")) == (None, None)
        assert "dial" not in settings


class TestNothingLive:
    """With the SSH Blocks not run, the pull fails at once and names the Blocks to run."""

    @pytest.mark.parametrize(
        ("path", "rows", "block_id"),
        [(SQL_PATH, SQL_ROWS, "sql"), (FIELDS_PATH, OS_ROWS, "search")],
        ids=["get-tables", "get-fields"],
    )
    def test_without_a_workbench_session_both_blocks_are_named(
        self,
        client: TestClient,
        test_id: str,
        workbench: Any,
        sql_pull: Any,
        os_pull: SteppedReads,
        path: str,
        rows: dict[str, Any],
        block_id: str,
    ) -> None:
        answer = outcome(client, path, request(rows, test_id, block_id))

        assert answer == {"status": "failed", "error": RUN_BOTH}
        assert (sql_pull.connects, os_pull.clients) == ([], [])

    @pytest.mark.parametrize(
        ("path", "rows", "block_id"),
        [(SQL_PATH, SQL_ROWS, "sql"), (FIELDS_PATH, OS_ROWS, "search")],
        ids=["get-tables", "get-fields"],
    )
    def test_with_no_live_session_both_blocks_are_named(
        self,
        client: TestClient,
        test_id: str,
        workbench: Any,
        sql_pull: Any,
        os_pull: SteppedReads,
        path: str,
        rows: dict[str, Any],
        block_id: str,
    ) -> None:
        workbench(SSHSessionRegistry())

        answer = outcome(client, path, request(rows, test_id, block_id))

        assert answer == {"status": "failed", "error": RUN_BOTH}
        assert (sql_pull.connects, os_pull.clients) == ([], [])

    @pytest.mark.parametrize(
        ("path", "rows", "block_id"),
        [(SQL_PATH, SQL_ROWS, "sql"), (FIELDS_PATH, OS_ROWS, "search")],
        ids=["get-tables", "get-fields"],
    )
    def test_with_the_session_live_but_no_tunnel_the_tunnel_block_is_named(
        self,
        client: TestClient,
        test_id: str,
        workbench: Any,
        sql_pull: Any,
        os_pull: SteppedReads,
        path: str,
        rows: dict[str, Any],
        block_id: str,
    ) -> None:
        workbench(live_registry())

        answer = outcome(client, path, request(rows, test_id, block_id))

        assert answer == {"status": "failed", "error": RUN_TUNNEL}
        assert (sql_pull.connects, os_pull.clients) == ([], [])

    @pytest.mark.parametrize(
        ("path", "rows", "block_id"),
        [(SQL_PATH, SQL_ROWS, "sql"), (FIELDS_PATH, OS_ROWS, "search")],
        ids=["get-tables", "get-fields"],
    )
    def test_an_active_session_of_another_test_counts_as_none(
        self,
        client: TestClient,
        test_id: str,
        workbench: Any,
        sql_pull: Any,
        os_pull: SteppedReads,
        path: str,
        rows: dict[str, Any],
        block_id: str,
    ) -> None:
        workbench(live_registry(tunnels=True), of_test="another-test")

        answer = outcome(client, path, request(rows, test_id, block_id))

        assert answer == {"status": "failed", "error": RUN_BOTH}
        assert (sql_pull.connects, os_pull.clients) == ([], [])

    @pytest.mark.parametrize(
        ("path", "rows", "block_id"),
        [(SQL_PATH, SQL_ROWS, "sql"), (FIELDS_PATH, OS_ROWS, "search")],
        ids=["get-tables", "get-fields"],
    )
    def test_a_tunnel_block_whose_session_id_cannot_resolve_counts_as_not_live(
        self,
        client: TestClient,
        test_id: str,
        workbench: Any,
        sql_pull: Any,
        os_pull: SteppedReads,
        path: str,
        rows: dict[str, Any],
        block_id: str,
    ) -> None:
        workbench(live_registry(), variables={})

        answer = outcome(client, path, request(rows, test_id, block_id))

        assert answer == {"status": "failed", "error": RUN_BOTH}
        assert (sql_pull.connects, os_pull.clients) == ([], [])


class TestInsideARemoteExecutionBody:
    """A Block in a Remote Execution body is pulled through the remote host's live session."""

    @pytest.mark.parametrize(
        ("path", "rows", "block_id"),
        [(SQL_PATH, REMOTE_SQL_ROWS, "sql-remote"), (FIELDS_PATH, REMOTE_OS_ROWS, "search-remote")],
        ids=["get-tables", "get-fields"],
    )
    def test_with_the_remote_session_not_live_its_open_block_is_named(
        self,
        client: TestClient,
        test_id: str,
        workbench: Any,
        sql_pull: Any,
        os_pull: SteppedReads,
        path: str,
        rows: dict[str, Any],
        block_id: str,
    ) -> None:
        workbench(live_registry(tunnels=True))

        answer = outcome(client, path, request(rows, test_id, block_id))

        assert answer == {"status": "failed", "error": RUN_SESSION}
        assert (sql_pull.connects, os_pull.clients) == ([], [])

    @pytest.mark.parametrize(
        ("path", "rows", "block_id", "of_test"),
        [
            (SQL_PATH, REMOTE_SQL_ROWS, "sql-remote", None),
            (FIELDS_PATH, REMOTE_OS_ROWS, "search-remote", None),
            (SQL_PATH, REMOTE_SQL_ROWS, "sql-remote", "another-test"),
            (FIELDS_PATH, REMOTE_OS_ROWS, "search-remote", "another-test"),
        ],
        ids=[
            "get-tables-never-run",
            "get-fields-never-run",
            "get-tables-session-of-another-test",
            "get-fields-session-of-another-test",
        ],
    )
    def test_without_a_workbench_session_of_the_test_its_open_block_is_named(
        self,
        client: TestClient,
        test_id: str,
        workbench: Any,
        sql_pull: Any,
        os_pull: SteppedReads,
        path: str,
        rows: dict[str, Any],
        block_id: str,
        of_test: str | None,
    ) -> None:
        if of_test is not None:
            workbench(live_registry(remote=True), of_test=of_test)
        active = wb_common._user_active_session.get(wb_common.DEFAULT_USER_ID, "")
        session = wb_common._workbench_sessions.get(active)
        assert session is None or session["test_id"] != test_id

        answer = outcome(client, path, request(rows, test_id, block_id))

        assert answer == {"status": "failed", "error": RUN_SESSION}
        assert (sql_pull.connects, os_pull.clients) == ([], [])

    @pytest.mark.parametrize(
        ("path", "rows", "block_id", "message"),
        [
            (SQL_PATH, REMOTE_SQL_ROWS, "sql-remote", SQL_REFUSED_FORWARD),
            (FIELDS_PATH, REMOTE_OS_ROWS, "search-remote", OS_REFUSED_FORWARD),
        ],
        ids=["get-tables", "get-fields"],
    )
    def test_a_remote_host_that_refuses_forwarding_is_named(
        self,
        client: TestClient,
        test_id: str,
        workbench: Any,
        sql_pull: Any,
        os_pull: SteppedReads,
        path: str,
        rows: dict[str, Any],
        block_id: str,
        message: str,
    ) -> None:
        workbench(live_registry(remote=True, refuses_forwarding=True))

        answer = outcome(client, path, request(rows, test_id, block_id))

        assert answer == {"status": "failed", "error": message}
        assert (sql_pull.connects, os_pull.clients) == ([], [])

    def test_get_tables_dials_the_forward_and_checks_the_blocks_own_host(
        self, client: TestClient, test_id: str, workbench: Any, sql_pull: Any
    ) -> None:
        workbench(live_registry(remote=True))

        answer = outcome(client, SQL_PATH, request(REMOTE_SQL_ROWS, test_id, "sql-remote"))

        assert answer["status"] == "done"
        [(rows, _timeout)] = sql_pull.connects
        assert rows["host"] in ("127.0.0.1", "localhost")
        assert rows["server_name"] == "db.private"

    def test_get_fields_dials_the_forward_and_checks_the_clusters_own_host(
        self, client: TestClient, test_id: str, workbench: Any, os_pull: SteppedReads
    ) -> None:
        workbench(live_registry(remote=True))

        answer = outcome(client, FIELDS_PATH, request(REMOTE_OS_ROWS, test_id, "search-remote"))

        assert answer["status"] == "done"
        [settings] = os_pull.clients
        dial_host, dial_port = settings["dial"]
        assert dial_host in ("127.0.0.1", "localhost")
        assert dial_port > 0
        assert (settings["url"].host, settings["url"].port) == ("search.private", 9200)
        assert (settings.get("server_name"), settings.get("host_header")) == (None, None)

    def test_a_forward_channel_that_fails_for_another_reason_still_dials(
        self, client: TestClient, test_id: str, workbench: Any, sql_pull: Any
    ) -> None:
        registry = live_registry(remote=True)
        record = registry.get(REMOTE_SESSION)
        assert record is not None
        record["connection"].open_connection = AsyncMock(
            side_effect=asyncssh.ChannelOpenError(
                asyncssh.OPEN_CONNECT_FAILED, "Connection refused"
            )
        )
        workbench(registry)

        answer = outcome(client, SQL_PATH, request(REMOTE_SQL_ROWS, test_id, "sql-remote"))

        assert answer["status"] == "done"
        [(rows, _timeout)] = sql_pull.connects
        assert rows["host"] in ("127.0.0.1", "localhost")
        assert rows["server_name"] == "db.private"
