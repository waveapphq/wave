# Shell Blocks: Shell Script and Shell Exec - integration E2E

End-to-end proof of the Shell Script and Shell Exec cases that need services:
Working Directory and Browse, also inside a Remote Execution body (SH-12), and a
Stop or a dropped session during a remote block (SH-17, SH-18). SH-1 to SH-11,
SH-13 to SH-16 and SH-19 need none and are in
`functional/script-blocks/shell-blocks/`, whose README also names the REQ and
SHRUN IDs both folders cover.

The fixture and script conventions are in
`functional/script-blocks/shell-blocks/README.md`, and the token helpers in
`functional/script-blocks/shell-blocks/shell-helpers.ts`. The host probe fixture
used by SH-17 and SH-18 (`fixture-host-probe.json`) names its bookend
`SH-17-probe-done-__TOKEN__`.

## Prerequisites

- Backend and frontend running on the worker's stack ports, and the shared
  execution environment (`ensureEnvironment` creates it if absent).
- `/bin/sh` (dash) and `/bin/bash` on the machine the backend runs on. The E2E
  image (Ubuntu 22.04) carries both.
- The real-service stack (see `tests/e2e/services/README.md`):
  - `sshd` - the shared OpenSSH host, used by the SH-12 remote-body run leg,
    SH-17 and SH-18, connection-scoped. SH-18 writes one per-run file,
    `/tmp/sh-18-<token>.pid`, the suite's only remote write.
  - `http-target` - SH-17 and SH-18 hold a remote request open against
    `https://http-target:9443/delay/60` (self-signed, `verify_ssl` false).

  ```bash
  ./scripts/e2e/e2e-stack.sh up --wait sshd http-target
  ```

- SH-17 and SH-18 share the `sshd` host with every other suite that opens a
  Remote Execution worker, so they judge only this run's own worker pids; the
  host-wide worker count is a non-vacuity check and is never asserted as zero.

## v-plugin-shell-script-paths-functional.spec.ts (SH-12)

Steps:
1. `fixture-paths.json`: `sh-pwd -> py-temp -> sh-mkdir -> sh-pwd-art -> bookend`.
   Run 1. `sh-pwd` leaves Working Directory empty and runs `pwd` -> `wd_default`;
   `py-temp` prints `tempfile.gettempdir()` -> `wave_temp`; `sh-mkdir` writes
   `sh-12-<token>/keep.txt` into the run's artifacts.
2. Open `sh-pwd-art`, expand Execution, Browse on Working Directory in folder
   mode, open the Artifacts tab, pick the folder `sh-12-<token>`, confirm, save,
   and press Run again (a full run; wait for the new session id).
3. `fixture-remote-gating.json` (never run): an SSH Session Open and a Remote
   Execution body holding File I/O `fio-inside`, Shell Script
   `shell-script-inside` and Shell Exec `shell-exec-inside`.
4. `fixture-remote-body.json` (imported with SSH injection, uses `sshd`): a
   top-level Shell Script runs `hostname` -> `wave_host`; in the body
   `shell-script-inside` runs `hostname` -> `body_host` and `ssh-session-exec`
   runs `hostname` -> `ssh_host`.

Validation:
- After run 1 `wd_default` equals `wave_temp`, an absolute path: an empty
  Working Directory starts the script in the temp folder Python reports on the
  machine the block runs on (SHRUN-10, REQ-3.4.3.11), never a fixed path.
- The picker's Reference line shows the scheme `artifact://` and the path
  `sh-12-<token>`; the Working Directory row and the saved Test hold
  `artifact://sh-12-<token>` as a literal (not an expression), and after the
  second run `wd_art` ends with `/sh-12-<token>`.
- In the body both shell blocks carry the locus badge `L` (`fio-inside` carries
  `R`); `shell-script-inside`
  shows Browse on Working Directory and, after switching to File, on Script
  File; `shell-exec-inside` shows Browse on Working Directory; `fio-inside` has
  no Browse on Path.
- After the remote-body run `body_host == wave_host` and `body_host != ssh_host`
  (SHRUN-1).

## v-plugin-shell-remote-stop-functional.spec.ts (SH-17, SH-18)

Steps:
1. `fixture-host-probe.json` (SSH injection): an SSH Session Exec prints the
   host-wide count of `wave-worker` processes into `host_probe` (seeded "seed").
   Run it first for the baseline, and again after each main run with the pid
   list written into its checker command, which prints `gone` or `alive` per pid.
2. SH-17 (`fixture-remote-stop.json`): in a Remote Execution body, a File I/O
   host read starts the worker, an SSH Session Exec prints the pids of this
   connection's own workers into `probe_during`, a Log prints
   `SH-17-armed-<token>`, and an HTTP block waits on the 60 s delay. Wait for the
   armed line, then Stop immediately.
3. SH-18 (`fixture-remote-drop.json`, its probe Test named `SH-18 probe <token>`):
   two SSH sessions; lane (a) is a Try/Catch whose try leg is the same body and
   whose catch leg logs `SH-18-caught-<token>`; the body records this run's own
   worker pid into `/tmp/sh-18-<token>.pid`; lane (b) waits 5 s and kills that
   worker's parent `sshd` process on the killer session, printing
   `dropped <pid> <ppid>` into `killed_pid`.
4. Before each probe run after a main run, the spec clears the workbench
   session, reopens the probe Test, types the checker for the recorded pids
   into its command through the config sheet, and saves the sheet and the
   workbench. Every run waits for its new session id.

Validation:
- The probe Test's first run reads a number, not its seed.
- SH-17: the run status reaches `stopped` within 10 s; `probe_during` holds at
  least one pid; the saved probe command is exactly the checker; every one of
  those pids reads `gone` in the probe Test's second run (SHRUN-15).
- SH-18: the run ends (any verdict) within 60 s and the console carries
  `SH-18-caught-<token>` after the killer lane's `Wait complete` line, so the
  catch comes from the drop and not from an earlier failure of the body;
  `probe_during` is exactly one pid; `killed_pid` reads
  `dropped <pid> <ppid>` whose pid is exactly that one; that pid reads `gone` in
  the probe Test's second run within 20 s, polled as in SH-17. No absolute
  host-wide count is asserted.
