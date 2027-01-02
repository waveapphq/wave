# Remote session lifecycle - integration E2E

Proves WAVE closes SSH sessions on a full run's clean end but keeps them live after ad-hoc runs
and after an Immediate Stop. Reuses `../remote-standalone/fixture.json` against the real-service
stack.

## Pre-requisites
- E2E stacks up; real-service stack up (`sshd` :9445 + internal `http-target`); shared env
  `E2E Execution Env`.

## Execution
Imports the shared fixture (SSH host injected), then drives full runs, a breakpointed
debug run with Immediate Stop, and ad-hoc Run Current.

## Validation
- T5: a full run executes the body on the host (real 200 from the stack-only `http-target`
  replayed from the worker log), then DRAINS the session at clean end - a follow-up Run Current
  on the remotable body block then FAILS (a live session would have passed).
- T6: a breakpoint on the container pauses the debug run after the session opened; Immediate Stop
  ends the run ("stopped") but KEEPS the session - a follow-up Run Current on the remotable body
  block runs ON THE HOST over the surviving session.
- T7: the Session Open Block connects through a TCP relay the spec opens on its own port; an ad-hoc
  run leaves one open socket, and Test Close closes it.

## Host checks

| Spec | Fixture | Host | What it proves |
|------|---------|------|----------------|
| `remote-host-nossl.spec.ts` | `fixture-host-nossl.json` | `sshd-nossl` (127.0.0.1:9466) | The host's `python3` cannot import ssl; the Remote Execution Block fails with `Remote interpreter 'python3' has no ssl module; Remote Execution needs Python with ssl`, and neither its body nor its then Block runs (REQ-3.4.1.3) |
| `remote-host-oldglibc.spec.ts` | `fixture-host-oldglibc.json` | `sshd-oldglibc` (127.0.0.1:9467) | A SQLite Block under Record and continue fails with reason Unsupported and `<host> cannot run SQLite: it has glibc 2.17; WAVE's build needs glibc 2.28 or newer`; the worker then holds no build; an Oracle Block, whose builds need glibc 2.17, passes on the same host (REQ-3.4.1.6, SQL-15) |
