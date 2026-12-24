"""Text a run produced stays text in a report, and the file blocks any other script (REQ-3.7.2.1).

Every value placed in the document is escaped unless it is WAVE's own markup. The document carries
a policy in its own head, for a report saved to disk or sent by mail: nothing is loaded, and only
WAVE's own inline script runs, named by its hash.
"""

import base64
import hashlib
from collections.abc import Callable
from html.parser import HTMLParser
from typing import Any

import pytest

from tests.api.reports.test_report_html import (
    make_block,
    make_error,
    make_log,
    make_regression_report,
    make_run,
    make_session_report,
    make_suite_report,
    make_test_report,
    render,
)

Report = dict[str, Any]
REPORTS: list[Any] = [
    pytest.param(make_test_report, id="test"),
    pytest.param(make_suite_report, id="suite"),
    pytest.param(make_regression_report, id="regression"),
    pytest.param(make_session_report, id="session"),
]


def hostile(place: str) -> str:
    """Text that adds an element, ends an attribute or starts an entity unless it is escaped."""
    return f"</td></title><script>{place}()</script><img src=x onerror='{place}()'>\"&amp;{place}"


class Document(HTMLParser):
    """The elements, attributes and text a browser finds in the report."""

    def __init__(self, html: str) -> None:
        super().__init__(convert_charrefs=True)
        self.tags: list[str] = []
        self.attributes: list[tuple[str, str | None]] = []
        self.text = ""
        self.scripts: list[str] = []
        self.metas: list[dict[str, str | None]] = []
        self._open: list[str] = []
        self.feed(html)
        self.close()

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.tags.append(tag)
        self.attributes += attrs
        self._open.append(tag)
        if tag == "meta":
            self.metas.append(dict(attrs))
        if tag == "script":
            self.scripts.append("")

    def handle_endtag(self, tag: str) -> None:
        while self._open and self._open.pop() != tag:
            pass

    def handle_data(self, data: str) -> None:
        if self._open[-1:] == ["script"]:
            self.scripts[-1] += data
        else:
            self.text += data


def policy_of(html: str) -> dict[str, list[str]]:
    """The directives of the policy the document carries in its head."""
    policies = [
        meta["content"] or ""
        for meta in Document(html).metas
        if (meta.get("http-equiv") or "").lower() == "content-security-policy"
    ]
    assert len(policies) == 1
    directives = [part.split() for part in policies[0].split(";") if part.strip()]
    return {name: sources for name, *sources in directives}


def hostile_run(order: int) -> Report:
    run = make_run(order, hostile("run"), suite_name=hostile("suite"))
    return {**run, "status": hostile("status"), "duration": 1.0}


def hostile_reports() -> dict[str, tuple[Report, list[str]]]:
    """Each kind of report with hostile text at every place a value is shown, and the places."""
    execution = {
        "id": hostile("id"),
        "name": hostile("name"),
        "environment": hostile("environment"),
        "triggered_by": hostile("user"),
        "status": hostile("status"),
        "started_at": hostile("started"),
        "duration": 1.0,
    }
    errors = [
        make_error(
            hostile("level"),
            message=hostile("message"),
            test_name=hostile("test"),
            suite_name=hostile("suite"),
            block_path=hostile("block"),
        )
    ]
    logs = [make_log(hostile("level"), hostile("line"), source=hostile("source"))]
    shared = {"errors": errors, "logs": logs}
    common = ["id", "name", "environment", "user", "level", "message", "block", "line", "source"]
    runs = {"runs": [hostile_run(1), hostile_run(2)], "blocks": []}
    return {
        "suite": (
            make_suite_report(
                execution={**execution, "entity_type": "suite"}, timeline=runs, **shared
            ),
            [*common, "run", "test"],
        ),
        "regression": (
            make_regression_report(
                execution={**execution, "entity_type": "regression"}, timeline=runs, **shared
            ),
            [*common, "run", "test", "suite"],
        ),
        "test": (
            make_test_report(
                execution={**execution, "entity_type": "test"},
                timeline={"runs": [], "blocks": [make_block(1, "n1", hostile("step"))]},
                **shared,
            ),
            [*common, "step"],
        ),
    }


class TestAPlainValueIsEscaped:
    """Whatever a value holds and wherever it is placed, it adds nothing to the document."""

    @pytest.mark.parametrize("kind", ["suite", "regression", "test"])
    def test_hostile_text_shows_as_text(self, kind: str) -> None:
        report, places = hostile_reports()[kind]

        found = Document(render(report))

        assert found.tags.count("script") == 1
        assert "img" not in found.tags
        assert not [name for name, _ in found.attributes if name.startswith("on")]
        assert [place for place in places if hostile(place) not in found.text] == []

    @pytest.mark.parametrize("make", [make_suite_report, make_regression_report])
    def test_an_order_and_a_count_are_escaped_like_every_text(
        self, make: Callable[..., Report]
    ) -> None:
        report = make()
        for row in report["timeline"]["runs"]:
            row["order"] = "<b>1</b>"
        report["summary"]["counts"]["total"] = "<b>4</b>"

        found = Document(render(report))

        assert "b" not in found.tags
        assert "<b>1</b>" in found.text
        assert "<b>4</b>" in found.text


class TestTheOwnMarkup:
    """WAVE's own elements, icons and signs are not escaped, and no text is escaped twice."""

    @pytest.mark.parametrize("make", REPORTS)
    def test_nothing_of_it_shows_as_text(self, make: Callable[..., Report]) -> None:
        html = render(make())

        # None of these reports holds a "<" or a "&" of its own.
        assert "&lt;" not in html
        assert "&amp;" not in html
        found = Document(html)
        assert found.tags.count("svg") == 3
        assert "\u00b7" in found.text
        assert "\u25b6" in found.text

    def test_a_text_is_escaped_once(self) -> None:
        html = render(make_suite_report(logs=[make_log("INFO", "a < b & c > 'd' \"e\"")]))

        assert "a &lt; b &amp; c &gt; &#x27;d&#x27; &quot;e&quot;" in html


class TestThePolicy:
    """The document names what a browser may do with it, with no header to rely on."""

    @pytest.mark.parametrize("make", REPORTS)
    def test_only_the_reports_own_script_runs(self, make: Callable[..., Report]) -> None:
        html = render(make())

        policy = policy_of(html)

        [script] = Document(html).scripts
        digest = base64.b64encode(hashlib.sha256(script.encode("utf-8")).digest()).decode("ascii")
        assert policy["script-src"] == [f"'sha256-{digest}'"]

    @pytest.mark.parametrize("make", REPORTS)
    def test_nothing_is_loaded_and_inline_styles_are_allowed(
        self, make: Callable[..., Report]
    ) -> None:
        policy = policy_of(render(make()))

        assert policy["default-src"] == ["'none'"]
        assert policy["style-src"] == ["'unsafe-inline'"]
        fetches = {name for name in policy if name.endswith("-src")}
        loaded = fetches - {"default-src", "script-src", "style-src"}
        assert [name for name in loaded if policy[name] != ["'none'"]] == []

    def test_it_comes_before_the_first_style_and_script(self) -> None:
        html = render(make_suite_report())

        place = html.lower().find("content-security-policy")
        assert place > html.index("<head>")
        assert place < html.index("<style>")
        assert place < html.index("<script")

    def test_text_of_a_run_never_reaches_it(self) -> None:
        plain = policy_of(render(make_suite_report()))
        report, _ = hostile_reports()["suite"]

        assert policy_of(render(report)) == plain
