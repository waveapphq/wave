# Ping functional suite

The local spec proves the Ping block sends real ICMP echo requests and reports what
came back on the WAVE server. With the remote spec
(`integration/network-checks/ping/v-plugin-ping-remote-functional.spec.ts`) it covers
REQ-3.3.4.4, REQ-3.4.1.9 and PING-1 to PING-16, apart from the ICMP-error and
path-MTU reply statuses of PING-15, which none of the three targets produces, and
the documentation half of PING-11, which a unit test covers.

| Spec | Fixture | Proves |
|------|---------|--------|
| `v-plugin-ping-local-functional.spec.ts` | `fixture.json` | Every permutation on the WAVE server |
| `v-plugin-ping-save-bounds-functional.spec.ts` | `fixture-save-bounds.json` | Every save refuses Minimum replies above Count; what the ceiling leaves alone saves and runs |

## Prerequisites

- Backend and frontend running on the worker's stack ports, and the shared
  execution environment (`ensureEnvironment` creates it if absent).
- Unprivileged ICMP open to the container's own user. Every container WAVE runs
  in carries `net.ipv4.ping_group_range=1000 1000`: the two podman run sites
  (`scripts/gate/15-playwright.sh`, `scripts/e2e/e2e-targeted-local.sh`) and the
  `sshd` compose service. Without it every ping fails with the privilege message.
- The specs need no service: none stands up for ICMP itself. The three targets are
  the dialing side's own loopback, the host as WAVE reaches it
  (`PING_GATEWAY_HOST`: 127.0.0.1 on the host, the slirp gateway 10.0.2.2 inside a
  shard container), and 192.0.2.1, a TEST-NET-1 address routed nowhere. No test
  needs internet egress.
- Nothing is shared and nothing is cleaned up: ICMP holds no server state, each
  block pings its own target and asserts on its own outputs.

## Steps

1. Run `./scripts/e2e/e2e-targeted-local.sh functional/network-checks/ping/v-plugin-ping-local-functional.spec.ts`.
2. Load the fixture, check it against the harness targets, and point the one
   gateway block at `PING_GATEWAY_HOST`.
3. Clear the workbench draft, import via `POST /tests`, and open the test in the
   workbench.
4. Confirm `POST /tests/{id}/validate?context=run` reports zero errors.
5. Pick the shared environment, press Run, and wait for the terminal state and
   the `ping-local-done` line.
6. Read the console and the session variables.
7. Delete the imported test.

## Validation - local

- **Validation:** zero errors; `POST /tests` reports no repairs.
- **Session outcome:** `passed`. Blocks that answer are successful, blocks under
  Record and continue are amber (`warning`), and the block under Fail the block
  inside the Try/Catch is red (`failed`).
- **Loopback:** Success true; Summary is one row with sent 2, received 2, loss
  0 and four round-trip figures that order min <= avg <= max; two Replies rows,
  each answered, from 127.0.0.1, 64 bytes, a hop limit above zero and a
  round-trip time. The console carries ping's own lines: the PING banner, one
  line per reply, `--- 127.0.0.1 ping statistics ---`, the packets-transmitted
  line and the rtt line.
- **Non-loopback host:** the same, and the Replies row names that host as the
  source. With Log Output off only the summary lines are written.
- **Advanced:** IP version IPv4, TTL, Don't fragment and a Source address the
  server holds all apply and the block still passes; Packet size 0 sends
  `0(28)` bytes and the reply is 8 bytes.
- **No reply:** Success false, Reason `NoReply`, Error `No reply from
  192.0.2.1`; every Replies row reads `timed out` with an empty source; Summary
  loss 100 and no round-trip figures; one warning per unanswered request, and
  the statistics are still written.
- **Pass when:** All replies, At least N replies and At least X% replies each
  pass on the loopback; on the silent host each fails with its own message and
  reason word - `NotAllReplied`, `TooFewReplies`, `RateTooLow`.
- **Timeout:** Reason `Timeout`, Error `Ping did not finish within 2 seconds`;
  fewer Replies rows than Count, because a request the bound never let out has
  no row; Summary counts only what went out; the statistics still reach the
  console.
- **Before any request:** an unresolvable host (`Unresolved`), a forced IPv6
  family the host has no address for (`Unresolved`) and a Source address the
  server does not hold (`Source`) each write only their failure line - no
  banner, no statistics - and leave Replies empty.
- **Fail the block:** the caught error and the ERROR line both read `No reply
  from 192.0.2.1`, and no Record warning is written.
- **Bindings:** every bound output reaches its downstream Log.

## Validation - save bounds

- **API saves:** a Test save, a Local Function body inside a Test and a
  library Function save of a Ping with Pass when At least N replies, Count 4
  and Minimum replies 5 answer 422 with `SETTING_ABOVE_MAXIMUM` `Setting
  'min_replies' of block 'ping' must be at most the value of setting 'count'
  (4), got 5`; an unset Count names its default 4.
- **Canvas Save:** a Test file edited by hand to hold that Ping (stored through
  the admin bulk route) opens, a Log edit makes it dirty, and Save shows
  `Cannot Save Test` with the same text; the reloaded Test holds no edit.
- **What saves:** Minimum replies equal to Count, a Minimum replies that Pass
  when Any reply does not use, an unset Count with Minimum replies 4, and
  Minimum replies or Count from an expression. The fixture validates with zero
  errors and runs: the three literal Blocks pass, the unset Count sends 4
  requests, and the two expressions fail their Blocks at the run with
  `Parameter 'min_replies' must be between 1 and <count>`, each caught by its
  Try/Catch; the run ends on `ping-bounds-done`.
