# V-CONSOLE-SOURCE-RESIZE: Source-Column Resize Handle Regression Guard

Pin the console panel's source/message column resize handle so two
historical regressions cannot recur:

1. Stale 12ch timestamp spacer in the resize-bar overlay (after
   `log-entry.tsx` bumped `TIMESTAMP_WIDTH_CH` to 18ch for the timezone
   token), which left the visible 1px line six characters left of the
   actual source-column boundary.
2. `all: unset` on the resize button reset `pointer-events` to
   `inherit`, picking up the parent overlay's `pointer-events: none`
   and silencing every hover/click. The Tailwind `pointer-events-auto`
   utility cannot win against an inline style.

## Prerequisites

- Backend running on the worker's backend port
- Frontend running on the worker's frontend port
- Shared E2E environment present (handled by `ensureEnvironment` at
  test start)

## Fixtures

- `fixture.json` - Three chained Log plugins (`log-a` → `log-b` →
  `log-c`) producing three log entries so the virtualizer mounts the
  source-column resize handle (handle is only rendered when
  `entries.length > 0`).

## Steps

1. Import the fixture and run it via the action-bar Run button. Wait
   for `data-status="passed"`.
2. Open the console panel (it starts collapsed by default).
3. Read the alignment metrics: handle's horizontal center vs. the
   source column's right edge.
4. Move the cursor away from the handle and read the resting
   inner-line `width`; hover the handle and read the hover width.
5. Drag the handle by `+60px`, then by `-120px`. After each drag
   capture the source column's pixel width.
6. In a second test, at a 1600 px wide window: give the first Log block
   the Name `Say hello`, run, and read the Source cell of its row. Read
   it again at a 1280 px wide window. Drag the handle far right, then
   far left, twice each way.

## Validation

- **Alignment**: `Math.abs(handleCenter - sourceRight) <= 2px` both
  before and after the drag pass (timestamp/level/source spacers in
  `content.tsx` and `log-entry.tsx` stay in lockstep).
- **Cursor**: `getComputedStyle(handle).cursor === 'col-resize'`
  (defends against the `all: unset` cascade race).
- **Inner line width**: `1px` at rest, `2px` after `handle.hover()`
  (defends against the lost-hover regression).
- **Drag delta**: `+60px` cursor delta widens the source column by
  ~60px (within ±1.5ch tolerance for chWidth jitter); subsequent
  `-120px` drag leaves the column ~60px narrower than the starting
  width.
- **Set width**: the Source cell is 20 characters wide by default at
  both window widths and shows `Log : Say hello` whole; a long drag
  right stops at 50 characters and a long drag left stops at 10, and a
  second drag the same way changes nothing. At every width the message
  starts 16 px after the Source and runs to the end of the row.

---

# V-CONSOLE-SETTINGS-PERSIST-FUNCTIONAL: Shared Persisted Display Settings

Guard: console display settings survive a reload. They are one remembered
per-browser preference shared by the live console, the Execution History
console, and the report log panel.

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- Shared E2E environment present (created by `ensureEnvironment` at test start)

## Fixtures

- Reuses `fixture.json` (three chained Log plugins), imported with a unique
  name and run as a TRACKED execution over REST so the history page and the
  report viewer have a persisted run to render.

## Steps

1. Run the fixture tracked; pre-generate its JSON report
2. In the live console: toggle all four display switches off and step the
   text size to 14; assert the persisted preference; reload and re-assert
3. Open the Execution History console: same switch states, hidden columns,
   14px rows, system rows filtered; toggle Timestamps back on there
4. Open the report log panel: the three shared column toggles apply, text
   size stays at the report default (12px), system rows are NOT filtered;
   toggle Source on from the report Columns picker
5. Return to the history console and assert the report-made change applies

## Validation

- **Persistence:** `wave-console-display-settings` carries every change and
  survives reload
- **Cross-surface:** live, history and report consoles all read AND write the
  same preference
- **Report reduction:** exactly the three column toggles follow the shared
  preference on the report panel; text size and the system-log filter stay
  workbench/history-only

---

# V-CONSOLE-RUN-ORDER: Consecutive Runs Stay In Time Order

Regression guard for the console interleaving consecutive runs. The console ordered its entries
on a per-session counter that restarts at zero on every run, and its "same
ordering domain" check only compared run ids that were all undefined - so
running the same test three times rendered every run's first line, then every
run's second line, and so on. Ordering now leads on the entry timestamp.

The unit guard is `frontend/tests/features/workbench/stores/log-store.test.ts`;
this is the end-to-end proof, read off the rendered console rows.

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- Shared E2E environment present (created by `ensureEnvironment` at test start)
- Reuses `fixture.json` (three chained Log plugins), so each run contributes a
  known first and last line

## Steps

1. Import the fixture and open it in the workbench; pick the shared environment
2. Press Run and wait until the run's last line has rendered
3. Press Run again WITHOUT clearing the console, and wait for the second copy
4. Read every rendered row (timestamp, level, message) by scrolling the
   virtualized console top to bottom

## Validation

- **Accumulation:** each of the three markers renders exactly twice - a second
  run adds to the console rather than replacing it
- **Run boundary:** the second run's first line renders BELOW the first run's
  last line, which is exactly what interleaving broke
- **Time order:** every row's rendered timestamp is greater than or equal to the
  row above it (a midnight rollover is unwrapped rather than read as a jump back)

---

The specs of this folder need no service.
V-CONSOLE-SOURCE-NAMES-FUNCTIONAL needs services and is in
`integration/console/console/README.md`.
