# V-CTRL-WAIT-UNTIL: Wait Until Control End-to-End

Verify that a mode change and the save keep a Wait Until's wires on the lanes
its mode draws. The spec that proves the checks, the retry lane and the timeout
is `integration/control-blocks/wait-until-control/v-ctrl-wait-until-functional.spec.ts`.

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- Shared execution environment (`ensureEnvironment` creates it if absent)
- No service: none of the specs here needs one
- `fixture-watch-wires.json` - one Retry wait whose condition already holds, a
  Log on its retry lane and a Log after it (used by the wires spec below)

## V-CTRL-WAIT-UNTIL-WIRES: the next wire across a mode change

`v-ctrl-wait-until-wires-functional.spec.ts` proves that a Wait Until mode
change takes only the retry lane's wire with it and keeps the wire to the next
Block (REQ-3.5.4.3, WAIT-3), and that the Test save removes and reports only
that wire (REQ-5.2.4.3).

### Steps

1. Build each Test from `fixture-watch-wires.json`, the mode and the wires set
   per case; a seed goes in via `POST /tests` with no repair allowed
2. Retry to Watch: open the Test, pick Watch in the Wait Until's window, Save
   the window, answer `Remove and save` in the `Remove links?` confirmation,
   Save the Test, reopen it and press Run
3. API: `POST /tests` a Watch wait with a retry wire and a next wire on `then`;
   `PUT /tests/{id}` a Retry wait to Watch with a retry wire and a next wire on
   the unnamed exit
4. Watch to Retry: seed a Watch wait with only its next wire, pick Retry in the
   window, Save the window, Save the Test, reopen it and press Run
5. Retry through the API: `POST /tests` a Retry wait with a retry wire and a
   next wire that names no lane; `PUT /tests/{id}` a Retry wait with no stored
   mode and its next wire alone, naming no lane; open the created Test and
   press Run

### Validation

- **Retry to Watch:** the window Save asks `Remove links?`; after
  `Remove and save` the retry lane and its wire are gone and the wire to
  `ww-after-log` is drawn from the single exit; the Test save lists no repair
  and stores that wire with no lane name; reopened, the canvas draws it, the
  run passes, `ww-after-ran` logs, the Log paints `success` and `ww-retry-ran`
  never logs
- **API save:** both saves store the wire into the wait and the next wire alone,
  on the unnamed exit, keep mode `watch`, validate with zero errors, and their
  `repairs` list holds only the retry wire `e-ww-retry`
- **Watch to Retry:** after the window Save the retry lane is drawn with no
  wire and the wire to `ww-after-log` leaves the `then` lane; the Test save
  lists no repair and stores it on `then`; reopened, the run passes and
  `ww-after-ran` logs
- **Retry through the API:** both saves store the next wire on `then`, the
  create keeps the retry wire on `retry`, neither lists a repair and the
  update validates with zero errors; the canvas draws the retry wire from the
  retry dot and the next wire from the `then` dot, the run passes,
  `ww-after-ran` logs and `ww-retry-ran` never logs

## V-CTRL-WAIT-UNTIL-ROUNDS: defaults, the Retry note and the rounds

`v-ctrl-wait-until-rounds-functional.spec.ts` proves that a new Wait Until,
from the palette or Quick Add, starts with Fail Current Scope on and the labels
`Timeout (ms)` and `Check Interval (ms)`, that the Retry description says a
failing retry Block ends the wait and points to Record and continue in both
modes, and that a run logs each round at INFO (REQ-3.5.4.3, REQ-3.5.4.4,
FIELD-8, WAIT-10, WAIT-11, WAIT-12).

`fixture-rounds.json` chains three Retry waits: one whose retry lane counts
three rounds, one whose retry lane holds a Python Block that fails with On
error set to Record and continue before it counts, and one whose retry lane
holds a Python Block that fails.

### Validation

- `[WAIT] Round <n> - condition not met` at INFO: rounds 1 to 3 of the first
  two waits and round 1 of the third
- The recorded failures keep the second wait polling until its condition holds
- The failing retry Block ends the third wait at once and the Test fails with
  `Block 'Fails in lane' failed: Script exited with code 3`

