"""Driver options that undo the TLS rows are refused before connecting (REQ-3.4.1.19, SQL-8)."""

import re
from typing import Any

import pytest

from tests.connectivity.sql.test_dialects import (  # noqa: F401
    _Driver,
    _rows,
    oracledb_driver,
    oracledb_parser,
    pg8000_driver,
    pymysql_driver,
    pytds_driver,
)
from wavecore.connectivity.sql._errors import SqlFailure
from wavecore.connectivity.sql.dialects import dialect

# Each network type: its driver fixture, its port and the name a refusal starts with.
_TYPES = {
    "postgresql": ("pg8000_driver", 5432, "PostgreSQL"),
    "mysql": ("pymysql_driver", 3306, "MySQL / MariaDB"),
    "oracle": ("oracledb_driver", 1521, "Oracle"),
    "mssql": ("pytds_driver", 1433, "SQL Server"),
}


def _named(option: str, shown: str | None) -> str:
    """The option as a refusal names it: with its value, or alone when the value is a secret."""
    return option if shown is None else f"{option} '{shown}'"


def _text_a(database: str, option: str, shown: str | None) -> str:
    return (
        f"{database} Driver option {_named(option, shown)} turns TLS off but TLS is on: "
        "turn TLS off with the TLS row instead"
    )


def _text_b(database: str, option: str, shown: str | None) -> str:
    return (
        f"{database} Driver option {_named(option, shown)} changes the certificate check the TLS "
        "rows set: use CA Certificate and Verify Server Certificate instead"
    )


def _text_c(database: str, option: str, shown: str | None) -> str:
    return (
        f"{database} Driver option {_named(option, shown)} uses TLS but TLS is off: "
        "turn TLS on, so the block's certificate rows apply"
    )


_TEXT_D = (
    "Oracle Driver option use_tcp_fast_open 'true' sends data before TLS starts but TLS is on: "
    "remove it"
)
_TEXTS = {"A": _text_a, "B": _text_b, "C": _text_c}

# (database type, option, value, text, the value as the refusal shows it, None for a secret)
_REFUSED_UNDER_TLS = [
    ("postgresql", "ssl_context", False, "A", "false"),
    ("postgresql", "ssl_context", True, "B", "true"),
    ("postgresql", "ssl_context", None, "B", "null"),
    ("mysql", "ssl_disabled", True, "A", "true"),
    ("mysql", "ssl", {"ca": "/certs/ca.pem"}, "B", '{"ca": "/certs/ca.pem"}'),
    ("mysql", "ssl_ca", "/certs/ca.pem", "B", "/certs/ca.pem"),
    ("mysql", "ssl_cert", "/certs/client.pem", "B", "/certs/client.pem"),
    ("mysql", "ssl_key", "/certs/client.key", "B", "/certs/client.key"),
    ("mysql", "ssl_key_password", "key-pass", "B", None),
    ("mysql", "ssl_verify_cert", False, "B", "false"),
    ("mysql", "ssl_verify_identity", False, "B", "false"),
    ("oracle", "ssl_context", True, "B", "true"),
    ("oracle", "wallet_location", "/wallets/app", "B", "/wallets/app"),
    ("oracle", "ssl_server_dn_match", True, "B", "true"),
    ("oracle", "ssl_server_cert_dn", "CN=db.internal", "B", "CN=db.internal"),
    ("mssql", "enc_login_only", True, "A", "true"),
    ("mssql", "cafile", "/certs/ca.pem", "B", "/certs/ca.pem"),
    ("mssql", "validate_host", False, "B", "false"),
]
_REFUSED_WITHOUT_TLS = [
    ("postgresql", "ssl_context", True, "true"),
    ("mysql", "ssl", {"ca": "/certs/ca.pem"}, '{"ca": "/certs/ca.pem"}'),
    ("mysql", "ssl_ca", "/certs/ca.pem", "/certs/ca.pem"),
    ("mysql", "ssl_cert", "/certs/client.pem", "/certs/client.pem"),
    ("mysql", "ssl_key", "/certs/client.key", "/certs/client.key"),
    ("mysql", "ssl_verify_cert", True, "true"),
    ("mysql", "ssl_verify_identity", True, "true"),
    ("oracle", "ssl_context", True, "true"),
    ("oracle", "wallet_location", "/wallets/app", "/wallets/app"),
    ("oracle", "ssl_server_dn_match", True, "true"),
    ("oracle", "ssl_server_cert_dn", "CN=db.internal", "CN=db.internal"),
    ("mssql", "cafile", "/certs/ca.pem", "/certs/ca.pem"),
    ("mssql", "enc_login_only", True, "true"),
]
# (database type, option, value): options that leave the TLS rows' promise as it is.
_ALLOWED_UNDER_TLS = [
    ("postgresql", "application_name", "wave-tests"),
    ("mysql", "ssl_disabled", False),
    ("mysql", "ssl_verify_cert", True),
    ("mysql", "ssl_verify_identity", True),
    ("mysql", "charset", "utf8mb4"),
    ("oracle", "ssl_version", "TLSv1_2"),
    ("oracle", "use_sni", True),
    ("oracle", "wallet_password", "wallet-pass"),
    ("oracle", "use_tcp_fast_open", False),
    ("oracle", "expire_time", 2),
    ("mssql", "appname", "wave-tests"),
    ("mssql", "enc_login_only", False),
    ("mssql", "validate_host", True),
]
_ALLOWED_WITHOUT_TLS = [
    ("postgresql", "ssl_context", False),
    ("mysql", "ssl_disabled", True),
    ("mysql", "ssl_verify_cert", False),
    ("mysql", "ssl_key_password", "key-pass"),
    ("oracle", "use_tcp_fast_open", True),
    ("oracle", "wallet_password", "wallet-pass"),
    ("mssql", "enc_login_only", False),
    ("mssql", "validate_host", False),
]
_DESCRIPTOR_KEYS = [
    pytest.param("SSL_SERVER_DN_MATCH", "TRUE", id="dn-match"),
    pytest.param("SSL_SERVER_CERT_DN", '"CN=db1"', id="cert-dn"),
    pytest.param("WALLET_LOCATION", "/wallets/app", id="wallet"),
]


def _exact(message: str) -> str:
    return f"^{re.escape(message)}$"


def _tls_rows(database_type: str, tls: bool, options: dict[str, Any]) -> dict[str, Any]:
    """Host rows with TLS as given and verification off, so no trust file is read."""
    port = _TYPES[database_type][1]
    return _rows(port=port, tls=tls, verify_ssl=False, driver_options=options)


def _driver(request: pytest.FixtureRequest, database_type: str) -> _Driver:
    driver: _Driver = request.getfixturevalue(_TYPES[database_type][0])
    return driver


def _tcps_descriptor(security: str) -> str:
    return (
        "(DESCRIPTION=(ADDRESS=(PROTOCOL=TCPS)(HOST=db1)(PORT=2484))"
        f"(CONNECT_DATA=(SERVICE_NAME=FREEPDB1))(SECURITY=({security})))"
    )


class TestRefusedWhileTlsIsOn:
    """An option that turns TLS off, or changes the certificate or name check, is refused."""

    @pytest.mark.parametrize(
        ("database_type", "option", "value", "text", "shown"), _REFUSED_UNDER_TLS
    )
    def test_the_option_fails_the_connect_before_anything_is_dialed(
        self,
        request: pytest.FixtureRequest,
        database_type: str,
        option: str,
        value: Any,
        text: str,
        shown: str | None,
    ) -> None:
        driver = _driver(request, database_type)
        rows = _tls_rows(database_type, True, {option: value})
        message = _TEXTS[text](_TYPES[database_type][2], option, shown)
        sql = dialect(database_type)

        with pytest.raises(SqlFailure, match=_exact(message)) as refused:
            sql.connect(rows, 30)

        assert refused.value.reason == "Validation"
        assert driver.calls == []

    def test_oracle_tcp_fast_open_is_refused_with_its_own_text(
        self, oracledb_driver: _Driver  # noqa: F811
    ) -> None:
        rows = _tls_rows("oracle", True, {"use_tcp_fast_open": True})
        oracle = dialect("oracle")

        with pytest.raises(SqlFailure, match=_exact(_TEXT_D)) as refused:
            oracle.connect(rows, 30)

        assert refused.value.reason == "Validation"
        assert oracledb_driver.calls == []

    @pytest.mark.parametrize(("key", "value"), _DESCRIPTOR_KEYS)
    def test_a_dsn_descriptor_key_that_changes_the_check_is_named_as_written(
        self, oracledb_parser: _Driver, key: str, value: str  # noqa: F811
    ) -> None:
        dsn = _tcps_descriptor(f"{key}={value}")
        rows = _rows(
            host="",
            port=1521,
            database="",
            server_name="",
            tls=True,
            verify_ssl=False,
            driver_options={"dsn": dsn},
        )
        after = re.escape(
            " changes the certificate check the TLS rows set: "
            "use CA Certificate and Verify Server Certificate instead"
        )
        oracle = dialect("oracle")

        with pytest.raises(SqlFailure) as refused:
            oracle.connect(rows, 30)

        assert re.fullmatch(f"Oracle Driver option {key} '.+'{after}", refused.value.message)
        assert refused.value.reason == "Validation"
        assert oracledb_parser.calls == []


class TestRefusedWhileTlsIsOff:
    """An option that turns TLS on while the TLS row is off is refused (text C)."""

    @pytest.mark.parametrize(("database_type", "option", "value", "shown"), _REFUSED_WITHOUT_TLS)
    def test_the_option_fails_the_connect_before_anything_is_dialed(
        self,
        request: pytest.FixtureRequest,
        database_type: str,
        option: str,
        value: Any,
        shown: str,
    ) -> None:
        driver = _driver(request, database_type)
        rows = _tls_rows(database_type, False, {option: value})
        message = _text_c(_TYPES[database_type][2], option, shown)
        sql = dialect(database_type)

        with pytest.raises(SqlFailure, match=_exact(message)) as refused:
            sql.connect(rows, 30)

        assert refused.value.reason == "Validation"
        assert driver.calls == []


class TestHarmlessOptionsPass:
    """Every option the refusal list leaves out reaches the driver as today."""

    @pytest.mark.parametrize(("database_type", "option", "value"), _ALLOWED_UNDER_TLS)
    def test_the_option_reaches_the_driver_while_tls_is_on(
        self, request: pytest.FixtureRequest, database_type: str, option: str, value: Any
    ) -> None:
        driver = _driver(request, database_type)

        dialect(database_type).connect(_tls_rows(database_type, True, {option: value}), 30)

        assert len(driver.calls) == 1

    @pytest.mark.parametrize(("database_type", "option", "value"), _ALLOWED_WITHOUT_TLS)
    def test_the_option_reaches_the_driver_while_tls_is_off(
        self, request: pytest.FixtureRequest, database_type: str, option: str, value: Any
    ) -> None:
        driver = _driver(request, database_type)

        dialect(database_type).connect(_tls_rows(database_type, False, {option: value}), 30)

        assert len(driver.calls) == 1

    @pytest.mark.parametrize(
        ("option", "value"),
        [("ssl_version", "TLSv1_2"), ("use_sni", True), ("wallet_password", "wallet-pass")],
    )
    def test_an_oracle_option_the_rows_allow_keeps_its_value(
        self, oracledb_driver: _Driver, option: str, value: Any  # noqa: F811
    ) -> None:
        dialect("oracle").connect(_tls_rows("oracle", True, {option: value}), 30)

        assert oracledb_driver.calls[0][option] == value

    def test_a_tcps_descriptor_without_a_check_key_reaches_the_driver(
        self, oracledb_parser: _Driver  # noqa: F811
    ) -> None:
        dsn = (
            "(DESCRIPTION=(ADDRESS=(PROTOCOL=TCPS)(HOST=db1)(PORT=2484))"
            "(CONNECT_DATA=(SERVICE_NAME=FREEPDB1)))"
        )
        rows = _rows(
            host="",
            port=1521,
            database="",
            server_name="db1",
            tls=True,
            verify_ssl=False,
            driver_options={"dsn": dsn},
        )

        dialect("oracle").connect(rows, 30)

        assert oracledb_parser.calls[0]["dsn"] == dsn
