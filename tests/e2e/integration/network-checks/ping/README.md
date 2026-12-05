# Ping integration suite

The remote spec proves the Ping block sends real ICMP echo requests and reports
what came back on a remote host inside a Remote Execution body (REQ-3.3.4.4,
REQ-3.4.1.9; PING-1, PING-3, PING-9, PING-14, PING-16). The specs that ping from
the WAVE server are in `functional/network-checks/ping/`.

| Spec | Fixture | Proves |
|------|---------|--------|
| `v-plugin-ping-remote-functional.spec.ts` | `fixture-remote.json` | The block runs on the remote host |

## Prerequisites

- Backend and frontend running on the worker's stack ports, and the shared
  execution environment (`ensureEnvironment` creates it if absent).
- Unprivileged ICMP open to the container's own user. Every container WAVE runs
  in carries `net.ipv4.ping_group_range=1000 1000`: the two podman run sites
  (`scripts/gate/15-playwright.sh`, `scripts/e2e/e2e-targeted-local.sh`) and the
  `sshd` compose service. Without it every ping fails with the privilege message.
- The real-service stack (see `tests/e2e/services/README.md`):
  - `sshd` - the OpenSSH host (127.0.0.1:9445 -> in-stack 22) the Remote
    Execution pushes its worker to.
  - `netcat-target` - an internal-only service, so only the remote host resolves
    it. The remote spec pings it by name; that is what makes the run a remote
    proof.

  ```bash
  ./scripts/e2e/e2e-stack.sh up --wait sshd netcat-target
  ```

- The other two targets need no service: the remote host's own loopback and
  192.0.2.1, a TEST-NET-1 address routed nowhere. No test needs internet egress.
- Nothing is shared and nothing is cleaned up: ICMP holds no server state, each
  block pings its own target and asserts on its own outputs.

## Steps

1. Run `./scripts/e2e/e2e-targeted-local.sh integration/network-checks/ping/v-plugin-ping-remote-functional.spec.ts`.
2. Load the fixture and check it against the harness targets.
3. Clear the workbench draft, import via `POST /tests`, and open the test in the
   workbench.
4. Confirm `POST /tests/{id}/validate?context=run` reports zero errors.
5. Read the locus badges off the canvas.
6. Pick the shared environment, press Run, and wait for the terminal state and
   the `ping-remote-done` line.
7. Read the console and the session variables.
8. Delete the imported test.

## Validation - remote

- **Validation:** zero errors; `POST /tests` reports no repairs.
- **Locus:** each of the three Ping blocks in the body carries one `R` badge;
  the SSH block, the container, the WAVE-side Ping block and the Log blocks
  carry none, and no `L` badge is painted.
- **Session outcome:** `passed`; the two recorded blocks are amber.
- **Remote-only target:** Success true; Summary sent 2, received 2, loss 0; two
  answered Replies rows whose source is the address the remote host resolved,
  which is not the loopback. Ping's own lines are written from the remote host,
  the summary line with `0% packet loss` as ping prints it.
- **Remote loopback:** answered, source 127.0.0.1 - the block pings with the
  remote host's own network. That block carries Host `localhost` and IP version
  IPv4, because the SSH host rewrite replaces every `127.0.0.1` Host in the
  fixture and `localhost` is the name it never touches.
- **Record and continue:** the silent host records Reason `NoReply` on the
  remote host too, and its summary line reads `1 packets transmitted, 0
  received, 100% packet loss`.
- **WAVE side:** the same Host pinged from WAVE fails with `Cannot resolve host
  'netcat-target'` and Reason `Unresolved`. That pair is the remote proof.
