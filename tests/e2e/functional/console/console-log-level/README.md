# Console log-level accumulation - functional E2E

Proves the console's Show list only filters the accumulated entries: changing it never wipes earlier runs' logs.

## Pre-requisites
- E2E stacks up; shared env `E2E Execution Env`. (No SSH simulator needed - pure UI/console.)

## Execution
Imports `fixture.json` (three Log nodes: INFO / WARN / INFO), then runs each via ad-hoc Run Current
(three distinct sessions accumulate in the console).

## Validation
- default INFO: all three run markers visible.
- WARN: only the WARN marker shows; the INFO markers are filtered out (not wiped).
- back to INFO: every earlier run's marker reappears.

---

# V-RUN-LOG-LEVEL: Log Level, Show and Run Log Level

`v-run-log-level.spec.ts`: Log Level in Runtime Options decides what the open Test writes, Show only filters it, and a
tracked run keeps the Run Log Level it started with.

## Pre-requisites
- E2E stacks up; shared env `E2E Execution Env`. The tracked case starts its own backend, so the shared stack stays at INFO.

## Execution
1. Run at INFO; read the Show list, `GET /workbench/session/logs` and the session report.
2. Switch Log Level to DEBUG during a Delay, filter with Show, switch back to INFO and run again.
3. Run at WARN, reset, close the Test and open it again.
4. Start a Suite, save Run Log Level DEBUG while it runs, then start it again.

## Validation
- At INFO no DEBUG line exists in the console, the log read, the report or WAVE's own log.
- DEBUG counts from the next line on; Show lists only levels written or being written and follows its start.
- A reset keeps the Log Level and a close drops it; the running Suite writes no DEBUG line and the next one does.
