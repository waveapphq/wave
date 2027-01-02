# V-RUNM-*: Live-Execution Mirroring Functional Suite

Verify that the holder's run is mirrored live to every watcher (banner phrase,
reflected environment, progressive console stream, block paint, live variable
values), that assistant-held runs borrow the session with auto-yield and hand
it back silently, that a take-over changes who controls a run and never what a
tab shows of it, that a run's states and lines belong to its Test, that a browsing watcher is a free read-only surface, and
that mirroring is strictly broadcast-only (a watched run leaves exactly the
same record as an unwatched one).

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- Shared E2E environment present (created by `ensureEnvironment` at test start)
- MCP specs enable the listener until-restart on the MCP port
  (backend port + 765) and drive it through
  `../../mcp/recipe-authoring/mcp_tool_client.py` in the backend poetry env

## Fixtures

- `fixture.json` - five Log plugins paced by four 1.5s Delay controls plus a
  mid-run Variable Setter (`runm_progress` = `halfway`), so console lines
  arrive at measurably distinct times and a live value change reaches
  watchers. Imported per test with a uniquified name.
- `fixture-browse.json` - the same Test with four 7.5s Delay controls, so the
  browse spec's holder run lasts 30 s and its running banner stays up for the
  whole check.

## Specs

| Spec | Covers |
|------|--------|
| `v-runm-person-functional.spec.ts` | Person-held run: running-live banner, run env readout vs differing local selection, Focus-Current-only toolbar, progressive arrivals (>= 3 distinct times), mid-run backlog join, paint + live variables, post-run persistence, take-over mid-run via the approval protocol: Stop for the taker, the run read to its end in both tabs |
| `v-runm-mcp-functional.spec.ts` | Assistant runs: auto-yield with no dialog, a running-live banner naming the client by its title (`Claude Code (MCP)` for a client named `claude-code`), silent hand-back with clean inherit and the environment picker keeping the run's environment, the picker left as it was when that environment is deleted while the run plays, attribution by the client's name (`mcp:claude-code`), dirty-holder refusal (run starts unmirrored), clean-again yields, suites never borrow, synchronous busy-guard conflict in the tool reply, immediate take-over grant against a run-holder, with Stop for the taker and the run followed to its end in both tabs, amend convergence (no stale resurrect), watch build binding the new test, the run fitting the whole test in a tab panned away (RUNM-11) |
| `v-runm-parity-functional.spec.ts` | Broadcast-only proof: watched vs unwatched runs of the same test produce identical report log rows, identical history payloads (apart from ids, timestamps and measured durations), and the mirror's live lines equal the Execution History repaint |
| `v-runm-browse-functional.spec.ts` | Browsing watcher: browsing banner + Watch Session pill, holder edits/runs never move the browsed view, Watch Session mid-run attaches into the live run, closing the mirrored test flips to browsing with no snap-back |
| `v-runm-holder-foreign-run-functional.spec.ts` | Holder tab with test A open while a tracked run of test B started over REST goes: it stays Idle on A with no badge, no line and no Stop, Run is refused, and B's end changes nothing |
| `v-runm-take-over-follow-functional.spec.ts` | A take-over during a person's run, a paused debug run, an assistant's run and a run started from a list: taker, former holder and a third tab show every Block, value and line to the end; Stop and the step buttons at the taker only; the taker cannot edit; its reload during the run; the run's environment at the end |
| `v-runm-late-tab-functional.spec.ts` | A tab opened during an assistant's run and one opened after it, with and without a take-over; a Test opened by link after a stopped debug run of another Test; the tabs that go to the results page: from a Run window and from View Running; a tab opened during a run started from the Tests list or in the Workbench, whose first reads of the session and of its holder answer only after the holder's canvas arrived |
| `v-runm-next-test-functional.spec.ts` | The next Test after an own, a watched and a taken-over run is clean in holder and watcher; an assistant's run takes the place of a tab's own Test; Reset in a watching tab |

## Validation

- **Banner phrases:** `read-only, running live` (both holder kinds while a run
  is in flight); browsing reads `Read-only` + `holds the workbench` /
  `is running a test in the workbench`
- **Watcher toolbar during a run:** disabled `Env: <run env>` readout +
  Focus Current only; no Run/Debug/Stop/step controls anywhere
- **Streaming:** row count grows at >= 3 distinct times spread over >= 2s;
  a joiner mid-run receives the backlog; entries persist after the run
- **Ownership:** auto-yield only for a clean idle person holder; dirty holders
  refuse (run proceeds unmirrored); silent hand-back on terminal; suites never
  claim; the busy guard rejects a second start in the tool reply
- **Environment after an assistant's run:** once the session is handed back,
  the tab's environment picker, empty before the run, shows the run's
  environment, enabled; when that environment was deleted through the API
  while the run played, the picker shows what it showed before the run
- **Take Over during a run, a person's or an assistant's:** every tab shows the
  run on to its end; the taker has no banner, reads Running and has Stop, the
  other tabs read `read-only, running live` with the `Env:` readout and no Stop;
  at the end the taker's environment control holds the run's environment and Run
  and Reset are on
- **Late first reads:** the tab's loading cover goes while the run still goes; the tab
  reads `read-only, running live` with the run's Test and its Block states
- **Results page:** only a tab that started the run in a Run window, came by View
  Running, or was opened during a run a person started from a list goes there; a
  tab that took over never does
- **Run state belongs to its Test:** the next Test reads Idle with no badge and an
  empty Console in every tab; a finished run shows again only on its own Test
- **Reset in a watching tab:** the window has `Run State`, locked on, and `Console
  Logs` only; it clears that tab and leaves the holder's tab, files and session
- **Parity:** log rows compared on (level, source, message) one-for-one in
  order; history payloads compared on block states, end-of-run variables and
  sequenced log rows
