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
- `fixture-fn-wait-wires.json` - a Function body: a Watch wait with a retry
  wire and a next wire, then a Retry wait whose next wire names no lane; the
  retry wire lands on the Log after the Retry wait, so every Block stays
  reached without it (used by the Function wires spec below, API only); the
  stranded Block spec below builds its body from this file's Watch wait and Log

## V-CTRL-WAIT-UNTIL-WIRES: the next wire across a mode change

`v-ctrl-wait-until-wires-functional.spec.ts` proves that a Wait Until mode
change takes only the retry lane's wire with it and keeps the wire to the next
Block (REQ-3.5.4.3, WAIT-3), and that the Test save removes and reports only
that wire (REQ-5.2.4.3).

### Steps

1. Build each Test from `fixture-watch-wires.json`, the mode and the wires set
   per case; a seed goes in via `POST /tests` with no repair allowed
2. Retry to Watch: open the Test, pick Watch in the Wait Until's window, Save
   the window, Save the Test, reopen it and press Run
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

- **Retry to Watch:** after the window Save the retry lane and its wire are
  gone and the wire to `ww-after-log` is drawn from the single exit; the Test
  save lists no repair and stores that wire with no lane name; reopened, the
  canvas draws it, the run passes, `ww-after-ran` logs, the Log paints
  `success` and `ww-retry-ran` never logs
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

## V-CTRL-WAIT-UNTIL-FN-WIRES: a Function body's wait wires

`v-ctrl-wait-until-fn-wires-functional.spec.ts` proves that the save puts a
Function body's Wait Until wires on the lanes each mode draws, the way the
Test canvas saves them (REQ-3.5.4.3, WAIT-3, REQ-3.1.2.4), and that the Test
save, the library save and a new library version all report the wire they
remove, with the path to the body that held it (REQ-5.2.4.3).

### Steps

1. Build the body from `fixture-fn-wait-wires.json`, the Watch wait's next
   wire on `then` in one case and on the unnamed exit in the other
2. `POST /functions` each body as a library Function named
   `v-wu-fn-wires-<case>-<6 hex>`, then `GET /functions/{id}`
3. `POST /tests` each body as the Local Function `fw-fn`, the one Block of a
   Test named `V-CTRL-WAIT-UNTIL-FN-WIRES <case> <unique>`, then
   `GET /tests/{id}`
4. `POST /functions` the body (next wire on `then`) as a library Function
   named `v-wu-fn-rep-<place>-<6 hex>`: once as the library Function's own
   flow, once inside the Local Function `fw-fn` of that flow; then
   `GET /functions/{id}`
5. `POST /functions` version 1.0.0 named `v-wu-fn-ver-<place>-<6 hex>`
   holding the body without the retry wire, at the same two places; then
   `POST /functions/{id}/versions` version 1.0.1 whose draft holds the retry
   wire, and `GET /functions/{id}?version=1.0.1`
6. `POST /functions/batch` the body at the same two places as two library
   Functions named `v-wu-fn-bat-<place>-<6 hex>`, then `GET /functions/{id}`
7. `POST /tests/batch` both cases as two Tests holding the Local Function
   `fw-fn`, then `GET /tests/{id}`
8. `POST /tests` a Test holding the body without the retry wire, then
   `PATCH /tests/batch` its workflow to the body with the retry wire

### Validation

- **Stored body, every save and every case:** the retry wire
  `e-fw-watch-retry` is gone, the Watch wait's next wire is stored on the
  unnamed exit, the Retry wait's next wire on `then`, and every other wire is
  stored as sent
- **Repairs:** every save answers with exactly one repair, the edge
  `e-fw-watch-retry`, reading `Connection fw-watch -> fw-after-retry was
  removed`; its function path is `fw-fn` when the wait sits in the Local
  Function body (Test save, library save, new version) and empty when it sits
  in the library Function's own flow
- **Batch repairs:** each batch answer lists that same repair under the id of
  each Function or Test it created or updated, in its `repairs` map

## V-CTRL-WAIT-UNTIL-FN-STRANDED: the save says why a Block is unreached

`v-ctrl-wait-until-fn-stranded-functional.spec.ts` proves that when the save
removes a Watch-mode wait's retry wire and that wire was the only way into a
Block, the refusal names the removed wire as the reason the Block is unreached
(REQ-3.5.4.3, WAIT-3, REQ-3.1.2.4, REQ-5.2.4.3). API only.

### Steps

1. Build a body from `fixture-fn-wait-wires.json`: the Watch wait, labeled
   `Watch ready`, with a retry wire to the Log `Retry log` (nothing else reaches
   it) and an unnamed next wire to another Log
2. `POST /functions` the body as a library Function named
   `v-wu-fn-stranded-<6 hex>`
3. `POST /tests` the body as the Local Function `fw-fn`, the one Block of a
   Test named `V-CTRL-WAIT-UNTIL-FN-STRANDED <unique>`
4. `POST /functions` a library Function named `v-wu-fn-nested-<6 hex>` whose
   one Block is the Local Function `fw-fn` running the body

### Validation

- **All three saves:** 422, and the one `NODE_UNREACHABLE` finding reads
  `Block 'Retry log' is not reachable from the Function's entry: its only wire
  came from the retry lane of Watch-mode Wait Until 'Watch ready', which was
  removed` (one line in the answer)
- **Nested body:** the library save checks the body inside its Local
  Function the way the Test save checks a body nested in a body
- **Nothing stored:** no library Function and no Test of that name exists
