# V-K8S-READ: the pre-run gate on the four K8s read Blocks

`v-k8s-config-refused.spec.ts` proves that the pre-run gate refuses a half-filled
K8s Get, K8s Events, K8s Logs or K8s Top Block. What the topic proves, the design
it is proved against, the option ids and the specs that run against the cluster
are in `integration/kubernetes/k8s-read/README.md`.

The option rows are case-table entries in `cases-refused.ts`, and
`fixture-refused-golden.json` is the checked-in golden fixture.

## Prerequisites

- Backend and frontend running (standard functional-stack ports) and the shared
  execution environment (`ensureEnvironment` creates it if absent). The spec
  needs no service.

## Option ids

Every leg carries the ids of the option rows it proves, as
`integration/kubernetes/k8s-read/README.md` describes.

### Local ids

| Local id | Where it rides | What it covers |
|---|---|---|
| `DIRTY-CANVAS` | `v-k8s-config-refused.spec.ts` | The pre-run gate checks the canvas that is about to run, not the last saved copy, and a valid dirty canvas still runs with no false block |
| `FN-BODY` | `v-k8s-config-refused.spec.ts` | The same gate reaches a half-filled read Block inside a Local Function body, on the run route and at save |
| `GET-KIND`, `GET-KIND-CUSTOM`, `EVENTS-KIND-CUSTOM`, `GET-KIND-DEFAULT`, `E-07-DEFAULT` | `cases-refused.ts`, `v-k8s-config-refused.spec.ts` | The Kind fields the matrix has no row for: Get's `kind_custom` while Resource Type is Custom and Events' `object_kind_custom` while scoping with Object Type Custom are holes, each with its negative; Get's `kind` (Resource Type Default) and Events' `object_kind` (E-07, scoping) are not holes: left out, the run takes their default `Pod` |

`TOP-DEFAULT-ALL` rides `cases-refused.ts` and `v-k8s-config-refused.spec.ts` too;
its row is in `integration/kubernetes/k8s-read/README.md`.

## Which file proves which rows

| File | Run | Option rows |
|---|---|---|
| `v-k8s-config-refused.spec.ts` | R8 | S-02, L-02, L-03, L-04, G-38, E-06, T-07 refused; E-07 and Get's `kind` take their default; plus the Local Function body route |

## Seeding and teardown

`v-k8s-config-refused.spec.ts` seeds nothing: it starts no execution except one
deliberate control run.
