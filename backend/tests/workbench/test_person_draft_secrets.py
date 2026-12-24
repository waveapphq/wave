"""The secrets of a draft a person edits (REQ-5.2.7.15, REQ-5.2.7.16, REQ-5.2.7.17, REQ-3.1.3.5).

What a holding tab streams reaches every other tab in the form a read of the saved Test gives the
browser: masked or sealed, never in clear. WAVE keeps the real values in memory and fills them in
when whoever continues the draft saves or runs it, for as long as the draft lasts.
"""

import json
import uuid
from collections.abc import Callable, Generator
from typing import Any
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from tests.api.services.workbench.parallel_harness import (
    assert_node,
    engine_registries,
    log_messages,
    log_node,
)
from tests.api.services.workbench.stored_run_harness import run_over_http, stored_test, tab
from tests.mcp.test_tools_watch import stored_secrets
from tests.workbench.browser_draft import (
    MASK,
    Draft,
    browser_variable,
    draft,
    held,
    in_a_row,
    placed,
    sent_body,
    setter_block,
    ssh_block,
    variable_of,
    vault_block,
)
from tests.workbench.conftest import FrozenClock
from tests.workbench.test_ownership_mirror import _fresh_ws
from wavecore.api.services.workbench import ownership
from wavecore.api.websocket import WebSocketManager
from wavecore.core.secrets import masking_settings
from wavecore.core.secrets.cipher import is_secret_envelope
from wavecore.core.secrets.sealing import unseal_all

__all__ = ["engine_registries", "tab"]

TOKEN = "typed-token-value"
PASSWORD = "typed-password-value"
ROW = "typed-row-value"
PIN = "typed-pin-value"
CODE = "typed-code-value"
GIVEN = "typed-input-value"
DEEP_PIN = "typed-deep-pin-value"
DEEP_CODE = "typed-deep-code-value"
DEEP_GIVEN = "typed-deep-input-value"
DEEP_ROW = "typed-deep-row-value"
TYPED = [TOKEN, PASSWORD, ROW, PIN, CODE, GIVEN, DEEP_PIN, DEEP_CODE, DEEP_GIVEN, DEEP_ROW]

TYPER = "typing-tab"
TAKER = "taking-tab"
REFUSED = "The value of secret variable 'token' has to be entered again"


@pytest.fixture(autouse=True)
def _blocks(engine_registries: Any) -> None:  # noqa: F811
    from wavecore.core.plugin_registry import register_plugin
    from wavecore.plugins.ssh_session_open import SSHSessionOpenPlugin

    register_plugin(SSHSessionOpenPlugin())


@pytest.fixture(autouse=True)
def _no_broadcast() -> Generator[None, None, None]:
    with patch.object(ownership, "_emit"):
        yield


@pytest.fixture
def reveal() -> Generator[Callable[..., Any], None, None]:
    """Turn a reveal control of Settings on; every one is off again after the test."""
    yield masking_settings.set_reveal_settings
    masking_settings.set_reveal_settings(test_variables=False, credential_inputs=False)


def filled_draft(test_id: str | None = None) -> Draft:
    """A draft that holds one secret of each kind, a Function inside a Function included."""
    deep = vault_block(
        "deep",
        pin=DEEP_PIN,
        code=DEEP_CODE,
        given=DEEP_GIVEN,
        body=[setter_block("deep-row", "inner_key", DEEP_ROW)],
    )
    deep["data"]["localDefinition"]["variables"].append(browser_variable("inner_key", ""))
    return draft(
        [
            browser_variable("token", TOKEN, secret=True),
            browser_variable("api_key", ""),
            browser_variable("region", "eu-west-1"),
        ],
        [
            ssh_block(PASSWORD),
            setter_block("set-key", "api_key", ROW),
            vault_block(pin=PIN, code=CODE, given=GIVEN, body=[deep]),
        ],
        test_id=test_id,
    )


def in_clear(frame: Any) -> list[str]:
    """The typed values the frame carries as they are."""
    text = json.dumps(frame)
    return [value for value in TYPED if value in text]


def node_of(nodes: list[dict[str, Any]], node_id: str) -> dict[str, Any]:
    data: dict[str, Any] = next(node["data"] for node in nodes if node["id"] == node_id)
    return data


def secret_places(frame: Draft) -> dict[str, Any]:
    """What the frame shows at each secret place of ``filled_draft``."""
    vault = node_of(frame["nodes"], "vault")
    deep = node_of(vault["localDefinition"]["workflow"]["nodes"], "deep")
    inner = node_of(deep["localDefinition"]["workflow"]["nodes"], "deep-row")
    return {
        "token": variable_of(frame, "token")["value"],
        "password": node_of(frame["nodes"], "open-ssh")["config"]["values"]["password"],
        "row": node_of(frame["nodes"], "set-key")["config"]["values"]["variables"]["api_key"],
        "pin": vault["localDefinition"]["variables"][0]["value"],
        "code": vault["localDefinition"]["outputs"][0]["default"],
        "given": vault["config"]["values"]["given"],
        "deep pin": deep["localDefinition"]["variables"][0]["value"],
        "deep code": deep["localDefinition"]["outputs"][0]["default"],
        "deep given": deep["config"]["values"]["given"],
        "deep row": inner["config"]["values"]["variables"]["inner_key"],
    }


MASKED = {"token": TOKEN, "pin": PIN, "code": CODE, "deep pin": DEEP_PIN, "deep code": DEEP_CODE}
SEALED = {
    "password": PASSWORD,
    "row": ROW,
    "given": GIVEN,
    "deep given": DEEP_GIVEN,
    "deep row": DEEP_ROW,
}


class TestWhatAWatchingTabReceives:
    """The frame carries each secret as a read of the saved Test gives it to the browser."""

    def test_no_typed_value_is_in_the_frame_or_the_cached_one(self) -> None:
        ownership.claim(TYPER, "Ashley")

        payload = ownership.apply_draft(TYPER, filled_draft())

        assert in_clear(payload) == []
        assert in_clear(ownership.get_shared_draft()) == []

    def test_a_declared_secret_shows_the_mask(self) -> None:
        ownership.claim(TYPER, "Ashley")

        shown = secret_places(ownership.apply_draft(TYPER, filled_draft()))

        assert {place: shown[place] for place in MASKED} == dict.fromkeys(MASKED, MASK)

    def test_a_block_setting_shows_a_sealed_value(self) -> None:
        ownership.claim(TYPER, "Ashley")

        shown = secret_places(ownership.apply_draft(TYPER, filled_draft()))

        assert [place for place in SEALED if not is_secret_envelope(shown[place])] == []
        assert {place: unseal_all(shown[place]) for place in SEALED} == SEALED

    def test_a_function_in_edit_mode_is_covered_too(self) -> None:
        ownership.claim(TYPER, "Ashley")
        frame = filled_draft()
        data = node_of(frame["nodes"], "vault")
        data.update(functionLifecycle="library", functionId="fn-1", editMode=True)
        data["draft"] = data.pop("localDefinition")

        payload = ownership.apply_draft(TYPER, frame)

        assert in_clear(payload) == []
        edited = node_of(payload["nodes"], "vault")["draft"]
        assert edited["variables"][0]["value"] == MASK

    def test_everything_that_is_no_secret_stays(self) -> None:
        ownership.claim(TYPER, "Ashley")

        payload = ownership.apply_draft(TYPER, filled_draft())

        token = variable_of(payload, "token")
        assert token["value"] == MASK
        assert (token["id"], token["type"], token["isSecret"]) == ("var-token", "string", True)
        assert variable_of(payload, "region") == browser_variable("region", "eu-west-1")
        assert node_of(payload["nodes"], "open-ssh")["config"]["values"]["username"] == "wave"
        assert payload["edges"] == filled_draft()["edges"]

    def test_a_secret_that_holds_nothing_stays_empty(self) -> None:
        ownership.claim(TYPER, "Ashley")
        frame = draft(
            [
                browser_variable("token", "", secret=True),
                browser_variable("other", TOKEN, secret=True),
            ]
        )

        payload = ownership.apply_draft(TYPER, frame)

        assert variable_of(payload, "other")["value"] == MASK
        assert variable_of(payload, "token")["value"] == ""

    def test_the_keys_of_a_secret_map_are_not_named(self) -> None:
        ownership.claim(TYPER, "Ashley")
        login = browser_variable(
            "login", {"hidden_key": TOKEN}, secret=True, elementTypes={"hidden_key": "string"}
        )
        login["type"] = "map"

        payload = ownership.apply_draft(TYPER, draft([login]))

        assert variable_of(payload, "login")["value"] == MASK
        assert "hidden_key" not in json.dumps(payload)

    async def test_the_tabs_get_it_masked_live_and_when_they_join_later(self) -> None:
        manager = WebSocketManager()
        holder, watcher, late = _fresh_ws(), _fresh_ws(), _fresh_ws()
        holder_id = await manager.connect(holder)
        manager.subscribe(await manager.connect(watcher), "workbench:draft")
        late_id = await manager.connect(late)
        ownership.claim(TYPER, "Ashley")

        await manager.handle_message(
            holder_id,
            json.dumps({"type": "draft_update", "holderId": TYPER, "snapshot": filled_draft()}),
        )
        await manager.handle_message(
            late_id, json.dumps({"type": "subscribe", "topic": "workbench:draft"})
        )

        for socket in (watcher, late):
            frames = [
                call.args[0]["payload"]
                for call in socket.send_json.call_args_list
                if (call.args[0].get("payload") or {}).get("event") == "draft_snapshot"
            ]
            assert len(frames) == 1
            assert in_clear(frames) == []
            assert variable_of(frames[0], "token")["value"] == MASK


class TestTheRevealControls:
    """While a control is on, its kind shows as a read of the saved Test then shows it."""

    def test_test_variables_shown(self, reveal: Callable[..., Any]) -> None:
        reveal(test_variables=True)
        ownership.claim(TYPER, "Ashley")

        shown = secret_places(ownership.apply_draft(TYPER, filled_draft()))

        assert [place for place in SEALED if not is_secret_envelope(shown[place])] == []
        assert {place: shown[place] for place in MASKED} == MASKED

    def test_credential_inputs_shown(self, reveal: Callable[..., Any]) -> None:
        reveal(credential_inputs=True)
        ownership.claim(TYPER, "Ashley")

        shown = secret_places(ownership.apply_draft(TYPER, filled_draft()))

        assert {place: shown[place] for place in MASKED} == dict.fromkeys(MASKED, MASK)
        assert [shown["password"], shown["given"], shown["deep given"]] == [
            PASSWORD,
            GIVEN,
            DEEP_GIVEN,
        ]
        # No control reveals a secret Setter row on a read.
        assert is_secret_envelope(shown["row"])
        assert is_secret_envelope(shown["deep row"])

    def test_a_control_turned_off_masks_the_next_frame(self, reveal: Callable[..., Any]) -> None:
        reveal(test_variables=True, credential_inputs=True)
        ownership.claim(TYPER, "Ashley")
        ownership.apply_draft(TYPER, filled_draft())

        reveal(test_variables=False, credential_inputs=False)
        payload = ownership.apply_draft(TYPER, filled_draft())

        assert in_clear(payload) == []


def takes_over(holder: str = TAKER) -> Draft:
    """The tab takes the slot by force and holds what the last frame showed it."""
    ownership.force_takeover(holder, "Will")
    shared = ownership.get_shared_draft()
    assert shared is not None
    return held(shared)


def typed_then_taken_over(frame: Draft) -> Draft:
    """One tab types the draft, another takes it over and sends it on, masked as it got it."""
    ownership.claim(TYPER, "Ashley")
    payload = ownership.apply_draft(TYPER, frame)
    assert in_clear(payload) == []
    taken = takes_over()
    ownership.apply_draft(TAKER, taken)
    return taken


async def save_new(client: httpx.AsyncClient, tab_state: Draft, holder: str) -> httpx.Response:
    return await client.post(
        f"/tests?holder_id={holder}",
        json={"name": f"Draft {uuid.uuid4().hex}", **sent_body(tab_state)},
    )


async def saved_secrets(
    client: httpx.AsyncClient, tab_state: Draft, holder: str = TAKER
) -> dict[str, Any]:
    """Every secret the Test stores after the tab saved its draft as a new one."""
    response = await save_new(client, tab_state, holder)
    assert response.status_code == 201, response.json()
    return stored_secrets(response.json()["data"]["id"])


async def refused_values(client: httpx.AsyncClient, tab_state: Draft, holder: str) -> list[str]:
    """What a save refuses, because nothing kept fills the mask."""
    response = await save_new(client, tab_state, holder)
    assert response.status_code == 422, response.json()
    return [
        error["message"]
        for error in response.json()["error"]["details"]
        if error["code"] == "MASKED_SECRET_VALUE"
    ]


class TestSaveOfADraftSomeoneContinues:
    """Save stores the real values, and never the mask."""

    async def test_a_tab_that_took_over_saves_every_secret(
        self, tab: httpx.AsyncClient  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(filled_draft())

        stored = await saved_secrets(tab, taken)

        # The Function and the one inside it name their secrets alike, so the values are compared.
        assert MASK not in stored.values()
        assert (stored["token"], stored["password"], stored["api_key"]) == (TOKEN, PASSWORD, ROW)
        assert stored["inner_key"] == DEEP_ROW
        assert {stored["pin"], stored["code"], stored["given"]} <= set(TYPED)

    async def test_the_secrets_of_one_function_keep_their_places(
        self, tab: httpx.AsyncClient  # noqa: F811
    ) -> None:
        first = vault_block("first", pin="pin-one", code="code-one", given="given-one")
        second = vault_block("second", pin="pin-two", code="code-two", given="given-two")
        ownership.claim(TYPER, "Ashley")
        payload = ownership.apply_draft(TYPER, draft([], [first, second]))
        assert (
            node_of(payload["nodes"], "first")["localDefinition"]["variables"][0]["value"] == MASK
        )
        taken = takes_over()
        ownership.apply_draft(TAKER, taken)

        response = await save_new(tab, taken, TAKER)

        assert response.status_code == 201, response.json()
        assert _function_secrets(response.json()["data"]["id"]) == {
            "first": ("pin-one", "code-one", "given-one"),
            "second": ("pin-two", "code-two", "given-two"),
        }

    async def test_the_draft_of_a_saved_test_stores_the_new_value(
        self, tab: httpx.AsyncClient  # noqa: F811
    ) -> None:
        test_id = stored_test(
            [log_node("log", "Log")],
            in_a_row([log_node("log", "Log")]),
            {"token": {"type": "string", "secret": True, "value": "saved-before"}},
        )
        taken = typed_then_taken_over(
            draft([browser_variable("token", TOKEN, secret=True)], test_id=test_id)
        )

        response = await tab.put(f"/tests/{test_id}?holder_id={TAKER}", json=sent_body(taken))

        assert response.status_code == 200, response.json()
        assert stored_secrets(test_id) == {"token": TOKEN}

    async def test_the_element_types_of_a_secret_map_come_back(
        self, tab: httpx.AsyncClient  # noqa: F811
    ) -> None:
        from wavecore.api.services.tests import service as test_service

        login = browser_variable(
            "login", {"user": TOKEN}, secret=True, elementTypes={"user": "string"}
        )
        login["type"] = "map"
        taken = typed_then_taken_over(draft([login]))

        response = await save_new(tab, taken, TAKER)

        assert response.status_code == 201, response.json()
        test_id = response.json()["data"]["id"]
        assert stored_secrets(test_id) == {"login": {"user": TOKEN}}
        raw = test_service.get_test_variables_raw(test_id) or {}
        assert raw["login"]["elementTypes"] == {"user": "string"}

    async def test_a_tab_that_reloads_saves_what_it_typed(
        self, tab: httpx.AsyncClient, frozen_clock: FrozenClock  # noqa: F811
    ) -> None:
        ownership.claim(TYPER, "Ashley")
        payload = ownership.apply_draft(TYPER, filled_draft())
        assert in_clear(payload) == []

        ownership.mark_away(TYPER)
        frozen_clock.advance(1)
        ownership.claim(TYPER, "Ashley")
        reloaded = held(payload)
        ownership.apply_draft(TYPER, reloaded)

        stored = await saved_secrets(tab, reloaded, TYPER)
        assert (stored["token"], stored["password"]) == (TOKEN, PASSWORD)

    async def test_a_tab_that_took_over_and_reloads_saves_them_too(
        self, tab: httpx.AsyncClient, frozen_clock: FrozenClock  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(filled_draft())

        ownership.mark_away(TAKER)
        frozen_clock.advance(1)
        ownership.claim(TAKER, "Will")
        ownership.apply_draft(TAKER, taken)

        stored = await saved_secrets(tab, taken)
        assert (stored["token"], stored["password"]) == (TOKEN, PASSWORD)

    async def test_a_reload_that_outlasts_the_grace_keeps_them(
        self, tab: httpx.AsyncClient, frozen_clock: FrozenClock  # noqa: F811
    ) -> None:
        ownership.claim(TYPER, "Ashley")
        payload = ownership.apply_draft(
            TYPER, draft([browser_variable("token", TOKEN, secret=True)])
        )
        assert in_clear(payload) == []

        ownership.mark_away(TYPER)
        frozen_clock.advance(ownership.AWAY_GRACE_SECONDS + 1)
        assert ownership.get_holder() is None
        ownership.claim(TYPER, "Ashley")
        ownership.apply_draft(TYPER, held(payload))

        assert await saved_secrets(tab, held(payload), TYPER) == {"token": TOKEN}


def _function_secrets(test_id: str) -> dict[str, tuple[Any, ...]]:
    """The secret local, output default and input of each Function Block the Test stores."""
    from wavecore.api.services.tests import service as test_service

    workflow = unseal_all(test_service.get_test_workflow_raw(test_id) or {})
    return {
        node["id"]: (
            node["data"]["localDefinition"]["variables"][0]["value"],
            node["data"]["localDefinition"]["outputs"][0]["default"],
            node["data"]["config"]["values"]["given"],
        )
        for node in workflow["nodes"]
    }


def one_secret(test_id: str | None = None) -> Draft:
    return draft([browser_variable("token", TOKEN, secret=True)], test_id=test_id)


class TestHowTheKeptValuesFollowTheDraft:
    """A masked frame carries them on, and each edit moves only its own."""

    async def test_many_masked_frames_carry_them_forward(
        self, tab: httpx.AsyncClient  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(filled_draft())
        for number in range(4):
            variable_of(taken, "region")["value"] = f"eu-west-{number}"
            ownership.apply_draft(TAKER, taken)

        stored = await saved_secrets(tab, taken)

        assert (stored["token"], stored["password"], stored["api_key"]) == (TOKEN, PASSWORD, ROW)

    async def test_a_newly_typed_value_replaces_its_kept_one(
        self, tab: httpx.AsyncClient  # noqa: F811
    ) -> None:
        frame = draft(
            [
                browser_variable("token", TOKEN, secret=True),
                browser_variable("other", ROW, secret=True),
            ]
        )
        taken = typed_then_taken_over(frame)
        variable_of(taken, "token")["value"] = "typed-again"
        shown = held(ownership.apply_draft(TAKER, taken))
        assert variable_of(shown, "token")["value"] == MASK
        ownership.apply_draft(TAKER, shown)

        assert await saved_secrets(tab, shown) == {"token": "typed-again", "other": ROW}

    async def test_a_cleared_value_is_not_filled_again(
        self, tab: httpx.AsyncClient  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(one_secret())
        variable_of(taken, "token")["value"] = ""
        ownership.apply_draft(TAKER, taken)

        assert await saved_secrets(tab, taken) == {"token": ""}

    async def test_a_renamed_variable_keeps_its_value(
        self, tab: httpx.AsyncClient  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(one_secret())
        variable_of(taken, "token")["name"] = "session_token"
        ownership.apply_draft(TAKER, taken)

        assert await saved_secrets(tab, taken) == {"session_token": TOKEN}

    async def test_a_variable_that_takes_a_freed_name_keeps_its_own_value(
        self, tab: httpx.AsyncClient  # noqa: F811
    ) -> None:
        frame = draft(
            [
                browser_variable("token", TOKEN, secret=True),
                browser_variable("other", ROW, secret=True),
            ]
        )
        taken = typed_then_taken_over(frame)
        taken["variables"] = [variable_of(taken, "other")]
        taken["variables"][0]["name"] = "token"
        ownership.apply_draft(TAKER, taken)

        assert await saved_secrets(tab, taken) == {"token": ROW}

    async def test_a_renamed_local_of_a_function_keeps_its_value(
        self, tab: httpx.AsyncClient  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(draft([], [vault_block(pin=PIN, code=CODE, given=GIVEN)]))
        local = node_of(taken["nodes"], "vault")["localDefinition"]["variables"][0]
        local["name"] = "door_pin"
        ownership.apply_draft(TAKER, taken)

        stored = await saved_secrets(tab, taken)

        assert stored == {"door_pin": PIN, "code": CODE, "given": GIVEN}

    async def test_the_value_of_a_deleted_variable_goes(
        self, tab: httpx.AsyncClient  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(one_secret())
        ownership.apply_draft(TAKER, {**taken, "variables": []})
        again = {**taken, "variables": [browser_variable("token", MASK, secret=True, var_id="v2")]}
        ownership.apply_draft(TAKER, again)

        assert await refused_values(tab, again, TAKER) == [REFUSED]


class TestWhatEndsTheKeptValues:
    """They end when the Test is saved, its edits are discarded or another Test is opened."""

    async def test_a_save(self, tab: httpx.AsyncClient) -> None:  # noqa: F811
        taken = typed_then_taken_over(one_secret())
        assert await saved_secrets(tab, taken) == {"token": TOKEN}

        assert await refused_values(tab, taken, TAKER) == [REFUSED]

    @pytest.mark.parametrize(
        ("other_test", "dirty"),
        [(False, False), (True, False), (True, True)],
        ids=["edits discarded", "another Test opened", "another Test opened and edited"],
    )
    async def test_another_surface(
        self, other_test: bool, dirty: bool, tab: httpx.AsyncClient  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(one_secret())
        assert ownership.kept_draft_secrets(None, TAKER) is not None
        surface = draft([], test_id=str(uuid.uuid4()) if other_test else None, dirty=dirty)

        ownership.apply_draft(TAKER, surface)
        ownership.apply_draft(TAKER, taken)

        assert await refused_values(tab, taken, TAKER) == [REFUSED]

    async def test_a_save_from_a_tab_that_does_not_hold_the_session_gets_none(
        self, tab: httpx.AsyncClient  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(one_secret())

        assert await refused_values(tab, taken, "watching-tab") == [REFUSED]
        assert await saved_secrets(tab, taken) == {"token": TOKEN}


def checks(name: str, value: str) -> dict[str, Any]:
    """An Assert that passes only when the variable holds the value, written there in two parts."""
    whole = f"{value[:3]!r} + {value[3:]!r}"
    node = assert_node(f"check-{name}", f"{name} == {whole}", name=f"Check {name}")
    node["data"]["config"]["values"]["assertions"][0]["id"] = f"holds-{name}"
    return node


def runnable(test_id: str, token: str = TOKEN, pin: str = PIN) -> Draft:
    """A draft whose run passes only with the typed values of its two secrets."""
    vault = vault_block(pin=pin, code=CODE, given=GIVEN, body=[checks("pin", PIN)])
    # Optional, so the Function also runs alone before any run of the Test.
    vault["data"]["localDefinition"]["inputs"][0].update(required=False, default="none")
    nodes = [checks("token", TOKEN), vault]
    return draft([browser_variable("token", token, secret=True)], nodes, test_id=test_id)


@pytest.fixture
def saved_id() -> str:
    """The saved Test under the draft, whose own secrets are older ones."""
    older = sent_body(runnable("", token="saved-token", pin="saved-pin"))
    return stored_test(older["workflow"]["nodes"], older["workflow"]["edges"], older["variables"])


async def _run(
    client: httpx.AsyncClient, tab_state: Draft, test_id: str, **request: Any
) -> dict[str, Any]:
    return await run_over_http(client, test_id, **sent_body(tab_state), **request)


class TestRunOfADraftSomeoneContinues:
    """A run of the holding tab uses the real values, in every way it can be started."""

    async def test_a_tab_that_took_over(
        self, tab: httpx.AsyncClient, saved_id: str  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(runnable(saved_id))

        session = await _run(tab, taken, saved_id, holder_id=TAKER)

        assert session["status"] == "passed", log_messages(session["session_id"])
        assert session["variables"]["token"] == TOKEN

    async def test_a_debug_run(self, tab: httpx.AsyncClient, saved_id: str) -> None:  # noqa: F811
        taken = typed_then_taken_over(runnable(saved_id))

        session = await _run(tab, taken, saved_id, holder_id=TAKER, breakpoints=[])

        assert session["status"] == "passed", log_messages(session["session_id"])

    async def test_a_single_block(
        self, tab: httpx.AsyncClient, saved_id: str  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(runnable(saved_id))

        session = await _run(tab, taken, saved_id, holder_id=TAKER, single_node_id="check-token")

        assert session["status"] == "passed", log_messages(session["session_id"])

    async def test_a_function_run_alone(
        self, tab: httpx.AsyncClient, saved_id: str  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(runnable(saved_id))

        session = await _run(
            tab,
            taken,
            saved_id,
            holder_id=TAKER,
            scope_mode="function",
            scoped_function_node_id="vault",
        )

        assert session["status"] == "passed", log_messages(session["session_id"])

    async def test_a_block_inside_a_function(
        self, tab: httpx.AsyncClient, saved_id: str  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(runnable(saved_id))

        session = await _run(
            tab,
            taken,
            saved_id,
            holder_id=TAKER,
            single_node_id="check-pin",
            function_path=["vault"],
        )

        assert session["status"] == "passed", log_messages(session["session_id"])

    async def test_the_tab_that_typed_it_after_a_reload(
        self, tab: httpx.AsyncClient, saved_id: str  # noqa: F811
    ) -> None:
        ownership.claim(TYPER, "Ashley")
        payload = ownership.apply_draft(TYPER, runnable(saved_id))
        assert variable_of(payload, "token")["value"] == MASK
        ownership.mark_away(TYPER)
        ownership.claim(TYPER, "Ashley")
        ownership.apply_draft(TYPER, held(payload))

        session = await _run(tab, held(payload), saved_id, holder_id=TYPER)

        assert session["status"] == "passed", log_messages(session["session_id"])

    async def test_a_draft_an_assistant_streamed(
        self, tab: httpx.AsyncClient, saved_id: str  # noqa: F811
    ) -> None:
        from wavecore.core.secrets.sealing import mask_workflow_node_secrets, seal_variables

        real = sent_body(runnable(saved_id))
        ownership.claim("assistant", "claude-code (MCP)", "mcp")
        shown = mask_workflow_node_secrets(real["workflow"])
        frame = {
            **shown,
            "variables": {"token": {**real["variables"]["token"], "value": MASK}},
            "test_id": saved_id,
            "dirty": True,
        }
        with patch.object(ownership, "broadcast_draft", new_callable=AsyncMock):
            await ownership.send_stream_frame(
                "assistant",
                frame,
                {
                    "test_id": saved_id,
                    "variables": seal_variables(real["variables"]),
                    "workflow": real["workflow"],
                },
            )
        ownership.force_takeover(TAKER, "Will")
        taken = runnable(saved_id, token=MASK, pin=MASK)
        ownership.apply_draft(TAKER, taken)

        session = await _run(tab, taken, saved_id, holder_id=TAKER)

        assert session["status"] == "passed", log_messages(session["session_id"])

    async def test_a_run_leaves_them_for_the_save(
        self, tab: httpx.AsyncClient, saved_id: str  # noqa: F811
    ) -> None:
        taken = typed_then_taken_over(runnable(saved_id))
        session = await _run(tab, taken, saved_id, holder_id=TAKER)
        assert session["status"] == "passed", log_messages(session["session_id"])

        response = await tab.put(f"/tests/{saved_id}?holder_id={TAKER}", json=sent_body(taken))

        assert response.status_code == 200, response.json()
        stored = stored_secrets(saved_id)
        assert (stored["token"], stored["pin"]) == (TOKEN, PIN)

    async def test_the_console_of_the_run_masks_them(
        self, tab: httpx.AsyncClient, saved_id: str  # noqa: F811
    ) -> None:
        frame = runnable(saved_id)
        frame["nodes"] = placed([*frame["nodes"], log_node("say", "Say", "'holds ' + token")])
        frame["edges"] = in_a_row(frame["nodes"])
        taken = typed_then_taken_over(frame)

        session = await _run(tab, taken, saved_id, holder_id=TAKER)

        messages = log_messages(session["session_id"])
        assert session["status"] == "passed", messages
        assert f"holds {MASK}" in messages
        assert TOKEN not in "\n".join(messages)

    @pytest.mark.parametrize("request_part", [{}, {"holder_id": "watching-tab"}])
    async def test_a_run_from_anywhere_else_fills_nothing_from_them(
        self,
        request_part: dict[str, str],
        tab: httpx.AsyncClient,  # noqa: F811
        saved_id: str,
    ) -> None:
        ownership.claim(TYPER, "Ashley")
        ownership.apply_draft(TYPER, runnable(saved_id))
        masked = runnable(saved_id, token=MASK, pin=MASK)

        session = await _run(tab, masked, saved_id, **request_part)

        assert session["variables"]["token"] == "saved-token"
        assert session["status"] == "failed"
