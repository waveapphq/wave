# V-SLOW-PATTERN-CHECK-FUNCTIONAL: slow patterns in checks and filters

`v-slow-pattern-check-functional.spec.ts`: a pattern that matches slowly in a check or in a table
filter holds up only its own run, and Stop or a Wait Until's Timeout ends the match
(REQ-3.3.1.2, REQ-3.4.1.18, REQ-3.5.4.3, REQ-3.2.2.4).

## Prerequisites

- Backend and frontend of the stack, and the shared execution environment (`ensureEnvironment`
  creates it if absent). No service.
- `helpers/slow-pattern.ts`: the pattern `(a+)+$`, the text lengths, and `answersWhile`, which sends
  another request ten times a second and fails as soon as one takes a second.
- `fixture-checks.json`: an Assert "matches regex", an Assert over a table `matches_regex` filter, a Log.
- `fixture-wait.json`: a Wait Until in Watch mode with a Timeout of 2000 ms, a Log.
- `fixture-lanes.json`: two Parallel lanes that read one expression variable with a slow filter.

## Steps

1. Run the checks on a text whose match takes some seconds, with other requests meanwhile.
2. Run them on a text whose match never ends in time, and press Stop during the check, then during
   the filter. Each Stop test first repeats step 1, so a WAVE that freezes fails before it.
3. Run the Wait Until on both texts.
4. Run the two lanes.

## Validation

- Every other request is answered in under 1 second during each match.
- The Assert ends `warning` with `Assertion failed: 1 of 1 assertions failed`, the filter Assert
  passes, and the run passes.
- Stop ends the run as `stopped` with the matching Block `stopped`, and no later Block runs.
- The Wait Until writes `[WAIT] Gave up after <n> ms: slow wait gave up`, `<n>` near its Timeout.
- Both lanes pass and log the same count.
