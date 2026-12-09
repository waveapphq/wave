# V-VMGR-RELOAD-VALUES Reload Keeps Values and Current Edits - Functional

A page reload brings back what the Variable Manager and the edit window's Current tab showed before it, for a
paused and for a stopped session (REQ-3.2.1.6): the values the session gave, the Current literal and expression
edits, and the definitions of what the session did not give.

## Prerequisites

- Backend on the shard's port (Playwright fixtures).
- Frontend on the shard's frontend port.

## Execution Steps

1. POST `fixture.json` to `/tests` and assert `POST /tests/{id}/validate` returns zero errors; open it in the
   workbench and expand the Variable Manager.
2. Pick the E2E environment, set a breakpoint on `gate` and start a Debug run; it pauses on `gate` after the Setter gave `a = run` and
   `n = 42`.
3. Pencil `a`, pill Current, field `x`, Save. Pencil `b`, pill Current, source `len(a) * 2`, Save.
4. Reload the page while paused; in a second test, Stop first and reload after it.
5. Read each row on the Current and the Definition eye, open the edit windows of `a` and `b` on Current, and
   read `GET /workbench/session` and `GET /workbench/{session_id}/variables`.

## Validation Criteria

- The fixture validates with zero errors before any UI interaction.
- After the reload, on Current: `a` reads `x`, `n` reads `42`, `b` reads `<not evaluated yet>`, `m` reads
  `plain`; on Definition: `a` reads `def`, `n` reads `5`, `b` reads `len(a)`. The eyes of `a`, `n` and `b` stay enabled.
- The edit window's Current tab shows `a` as Kind Literal with `x` and `b` as Kind Expression with `len(a) * 2`.
- The session read lists the Test scope only; the variables read marks `a`, `n` and `b` as given, and `b` with
  its Current expression edit.
