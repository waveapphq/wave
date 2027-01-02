# V-PLUGIN-FILEIO-REMOTE-FUNCTIONAL: File I/O inside a Remote Execution body

Proves the File I/O block works on the execution host when a Remote Execution
container holds it, and that the effects are on the host's own filesystem and
not on WAVE. A second leg proves the other half of the rule: a WAVE-side
`testdata://` path on a block inside the body saves, and the remote host refuses
it when the run reaches the block (REQ-3.4.1.10, REQ-3.4.1.3, REQ-5.1.5;
decision FIO-10).

## Prerequisites

- Backend and frontend running on the worker's stack ports.
- Shared execution environment (`ensureEnvironment` creates it if absent).
- The real-service stack must be running (see `tests/e2e/services/README.md`).
  One service is needed:
  - `sshd` - the OpenSSH host (127.0.0.1:9445 -> in-stack 22) the Remote
    Execution pushes its worker to. Its `python3` meets the container's
    interpreter floor and its `/tmp` is writable by the `wave` user.

  ```bash
  ./scripts/e2e/e2e-stack.sh up --wait sshd
  ```

- The SSH block carries the fixture host sentinel; the `injectSsh` import option
  rewrites it to the shard's gateway. The spec asserts the fixture's host,
  port, user and password against `SSH_FIXTURE_HOST_SENTINEL`, `SSH_MAIN_PORT`,
  `SSH_STACK_USER` and `SSH_STACK_PASSWORD` from `helpers/config.ts`, so a stack
  change cannot leave a stale literal behind.
- `remote.fixture.json` - one SSH session to the host, an SSH Session Exec that
  seeds `seed/marker.txt` under the run folder, then a Remote Execution body of
  seven File I/O blocks (create folder, write, read, read the seeded marker,
  stats with size and sha256, recursive list with sizes, delete) and a `then`
  branch that probes the host for the removed folder and logs the bookend.
  The run folder is a test variable the spec fills in per run.
- `abort-scheme.fixture.json` - the same shape reduced to one SSH Session Open,
  a Remote Execution container and a single File I/O read whose Path is
  `testdata://orders.csv`, and a `then` branch that logs `abort-scheme-then`.

## Isolation on the shared stack

The `sshd` host is shared by every parallel shard, so each run works under its
own `/tmp/wave-e2e-fio-<8 hex>` folder, named from a fresh UUID at test start.
The workflow's own last body block deletes that folder, and the `then` branch
probes the host to prove it is gone, so a passing run leaves the host exactly as
it found it. Each spec imports its own Test under a unique name and deletes it
in teardown, which cascades to the test's data folder. No server state is reset.

## Steps

1. Load `remote.fixture.json`, check its SSH target against the harness
   constants, and set the run folder variable to a fresh unique path.
2. Import via `POST /tests` and confirm `POST /tests/{id}/validate` reports zero
   errors, then open the test in the workbench.
3. Read the locus badges off the canvas before running anything.
4. Pick the shared environment, press Run, and wait for the terminal state and
   the run's bookend line.
5. Read the console and the session variables the run left behind.
6. Import the abort fixture the same way, confirm it validates with zero
   errors, press Run and wait for the refusal on the console.
7. Delete both imported Tests.

## Validation

- **Locus:** each of the seven File I/O blocks inside the body carries one `R`
  badge; the SSH blocks, the container and the `then` branch carry none, and no
  `L` badge is painted anywhere.
- **Round trip on the host:** the read returns the written payload byte for
  byte, and the plugin's own lines name the absolute host paths
  (`Created folder <run>/deep`, `Wrote N characters to <run>/deep/notes.txt`,
  `Read N characters from <run>/deep/notes.txt`).
- **The body's filesystem is the host's:** the body reads
  `<run>/seed/marker.txt`, a file only the SSH session created, and gets its
  contents back. The SSH session's own `hostname` reads `wave-e2e-host`.
- **Stats:** `exists` true, `type` `file`, `size` equal to the payload's byte
  length, `checksum` equal to the sha256 of the payload, and a non-empty
  modification time.
- **List:** five columns (Size adds the fifth), four rows in path order -
  `deep`, `deep/notes.txt`, `seed`, `seed/marker.txt` - with the folder and file
  types and the payload's size on the written file; `count` is 4.
- **Cleanup:** `Deleted <run>` on the console and the host-side probe reads
  `gone`.
- **Session outcome:** `passed`, with every block successful and
  `fileio-remote-done` bookending the run.
- **Run-time refusal:** the abort fixture saves and validates with zero errors.
  Its run fails; the console carries
  `testdata:// paths are not available on the remote host - use an absolute or relative path on the remote host`
  verbatim at the end of the File I/O block's failure line, the block is painted
  failed, and `abort-scheme-then` never appears.

## V-PLUGIN-FILEIO-REMOTE-NON-UTF8-FUNCTIONAL: names that are not UTF-8 on the host

`v-plugin-fileio-remote-non-utf8-functional.spec.ts` with `non-utf8.fixture.json`
(REQ-3.4.1.10, REQ-4.6.9). An SSH Session Exec makes two files under a
per-run `/tmp/wave-e2e-fio-nu-<8 hex>` folder with an ASCII command: one whose
name holds the byte E9 (Latin-1 for e with an acute accent, made with `printf`
and `\351`), and the same word in UTF-8. A Try/Catch holds the Remote Execution
body; its Finally path removes the folder and probes that it is gone. The spec
fills in the folder and the two file texts in place of `__DIR__`, `__LATIN__`
and `__UTF8__`.

- **List:** the body's List passes and shows the byte as `\xe9` in the first
  name and the UTF-8 name unchanged, each with its size; the console says `Listed 2 entries in <run>`.
- **Acting on the listed path:** Read and Stats of the listed `\xe9` path reach
  the file (the Read line names that path); Copy to `copy\xe9.txt` reads back
  the same text; Move to `moved\xe9.txt` and the two Deletes leave only the UTF-8
  name.
- **Log:** a Log on WAVE of the two listed names passes and shows the `\xe9` form.
- **Session outcome:** `passed`, every Block successful, the probe reads `gone`.

## V-PLUGIN-FILEIO-REMOTE-TILDE-FUNCTIONAL: a path that starts with ~ on the host

`v-plugin-fileio-remote-tilde-functional.spec.ts` with `tilde.fixture.json`
(REQ-3.4.3.12). Inside a Remote Execution body a File I/O path that is `~` or
starts with `~/` means the SSH user's home folder, the same place a relative
path starts. An SSH Session Exec reads that home with `cd ~ && pwd` first. The
spec fills in a per-run file name `wave-e2e-tilde-<8 hex>.txt`, which the paths
reach as the `file_name` variable.

- **Write:** Write to `~/<name>` logs `Wrote N characters to <home>/<name>`.
- **Read:** Read of the plain `<name>` and Read of `~/<name>` both return the
  payload.
- **List:** List of a bare `~` logs `Listed N entries in <home>` and holds
  `<name>` as a file.
- **Copy and Delete:** Copy from `~/<name>` to `<name>.copy` logs
  `Copied <home>/<name> to <home>/<name>.copy`; Read of `~/<name>.copy` returns
  the payload; Delete of `~/<name>.copy` logs `Deleted <home>/<name>.copy`.
- **On the host:** an SSH probe in home finds `<name>`, finds nothing under a
  folder named `~`, and no longer finds the copy.
- **Session outcome:** `passed`, every Block successful; the Finally path removes
  the files, and an empty folder named `~` if one was made, then reads `gone`.

## Running it

```bash
# from the repository root
./scripts/e2e/e2e-targeted-local.sh integration/data-blocks/file-io-remote/v-plugin-fileio-remote-functional.spec.ts
./scripts/e2e/e2e-targeted-local.sh integration/data-blocks/file-io-remote/v-plugin-fileio-remote-non-utf8-functional.spec.ts
./scripts/e2e/e2e-targeted-local.sh integration/data-blocks/file-io-remote/v-plugin-fileio-remote-tilde-functional.spec.ts
```

The suite runs in the `integration-workflow` project.
