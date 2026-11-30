# V-RC-FUNCTIONAL: Run-Current (in-memory body execution)

A dirty canvas runs its EXACT in-memory body, not the last-saved backend state
(REQ-3.2.1.1, REQ-3.2.1.2). No run-confirm modal.

## Prerequisites

- A running stack (the functional config seeds its own data via REST). The spec needs
  no service.

## Steps (per test)

1. **A - whole Test**: seed a Test with two enabled Logs; open it; right-click the
   second Log and Disable it; Run.
2. **B - drilled scope**: seed a local Function with two inner Logs; drill in via the
   dig-in chevron; disable an inner Log; Run Scope.
3. **C - in-Test edit mode**: seed a CLEAN published reference; open; enter edit mode
   via the kebab (client-side); Run.
4. **D - WARN**: seed a top-level edit-mode instance; open; Run by test id.

## Validation

- **A**: the kept line runs; the disabled line does NOT (proves the in-memory body ran).
- **B**: the run dispatches `scope_mode=function` AND an in-memory `workflow`; the kept
  inner line runs, the disabled inner line does NOT.
- **C**: the edit-mode WARN line surfaces (proves run-current threaded the in-memory edit
  state - a run of the clean on-disk ref would not warn).
- **D**: exactly one edit-mode WARN line is emitted.
- No test ever shows a "Save and Run" / run-confirm dialog.
