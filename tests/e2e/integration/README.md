# Integration Tests

End-to-end tests that exercise real backend execution against a service or a simulator - importing fixtures, running workflows, and verifying results against the actual API. The other side is a service of the compose stack under `../services/`, or a simulator the spec starts itself. These tests are **separate from functional and visual tests** and use their own Playwright config. The tests that need WAVE alone are in [../functional/README.md](../functional/README.md).

## Running

```bash
# From the root of the clone: the whole integration group
./scripts/e2e/e2e-integration.sh

# All three groups
./scripts/gate/15-playwright.sh full

# Run specific specs, with paths relative to tests/e2e/:
./scripts/e2e/e2e-targeted-local.sh integration/http/http-plugin/v-plugin-http-execution.spec.ts
```

Each of these runs starts the backend and the frontend in containers. The first two also start every service of the stack; `e2e-targeted-local.sh` starts only the services the specs' folders list in `../services/spec-services.json`, or every service when a folder is not in it.

External-protocol suites (HTTP, SSH, Remote Exec) target the real compose service stack - `http-echo`, `sshd`, `http-target`, and friends - managed by `scripts/e2e/e2e-stack.sh` and documented in `../services/README.md`.

**Important**: Integration tests are NOT registered in `playwright.config.ts`. They run exclusively via `playwright.integration.config.ts`. Gate 15 (`15-playwright.sh`) runs them as a separate step, after the functional tests and before the visual tests.

## Execution Order

Three projects, declared in this order and with NO Playwright `dependencies` between them:

1. **`integration-destructive`** - Export and import secrets, and the default host key action set in Settings (the specs of `destructiveTests`)
2. **`integration-workflow`** - Every other spec under `integration/` (fixture-based, non-destructive)
3. **`integration-dark`** - Specs in the dark theme with the 30 s test and 5 s expect timeouts (the specs of `darkTests`)

A dependency is deliberately absent: it would force `--shard` to replicate every destructive test into every shard. Isolation comes from the shard instead - each shard container runs a single worker against its own backend stack with its own store root (`WAVE_STORAGE_BASE_PATH`).

## Test Categories

### Workflow Execution Tests (fixture-based)

These tests follow a common pattern: load a `fixture.json` containing a pre-built workflow, import it via `POST /tests`, navigate to the workbench, run the workflow, and verify node statuses + console log output.

| Suite | Directory | Nodes | Coverage |
|-------|-----------|-------|----------|
| [HTTP Plugin](#http-plugin) | `http/http-plugin/` | 55 (26 HTTP + 25 Log + 4 Try/Catch) | All 7 HTTP methods, 14 parameters, 6 output variables, SSL, redirects, retries, timeouts |
| [HTTP Block Flow](#http-block-flow) | `http/http-plugin/` (`flow-fixture.json`) | 24 (13 HTTP + 7 Log + File I/O + 3 Try/Catch) | Auth helpers + masking, GET-with-body, form/multipart/file body modes, file response mode (artifact + sha256), max_size cap, combined DEBUG trace, dynamic-map Content-Type conflict |
| [Wait Until Control](#wait-until-control) | `control-blocks/wait-until-control/` | `fixture.json` (four waits chained through their `then` lanes) and `fixture-fail-scope.json` (one failing wait) | A retry lane polling `http-echo` until the condition holds, the informational and the failing timeout, Watch mode on an already-true condition, and a disabled wait; the mode change and save specs are in [the functional group](../functional/README.md#wait-until-control) |
| [K8s Connect](kubernetes/k8s-connect/README.md) | `kubernetes/k8s-connect/` | Per-spec, built by `helpers/k8s-nodes.ts` | K8s Connect against the real kwok cluster: the credential matrix (static token, service-account token request, client certificate), the run-token denial, a tunneled Connect with `tls_server_name` and a CA with verification on, the session reveal, and the value-editor guard |
| [K8s Read](kubernetes/k8s-read/README.md) | `kubernetes/k8s-read/` | Per-spec, built by `helpers/k8s-nodes.ts` from a case table | Get / Events / Logs / Top against the real kwok cluster plus a fault-injecting stub: the option matrix under the README's option ids - the shared session, timeout, namespace and impersonation set, kind resolution across 23 Kinds, the selectors and output formats, log tail / since / timestamps / previous, pod and node metrics, the read failures, and a read cut short by its Parallel lane's time limit staying silent once the cluster's held answer is finally due |
| [K8s Exec](kubernetes/k8s-exec/README.md) | `kubernetes/k8s-exec/` | Per-spec, built by `helpers/k8s-nodes.ts` from a case table | Exec / Script / Copy over kwok's real exec channel: container selection, working directory, exit codes and stderr, stdin-fed interpreters, and file transfer in both directions |
| [K8s Write](kubernetes/k8s-write/README.md) | `kubernetes/k8s-write/` | Per-spec, built by `helpers/k8s-nodes.ts` from a case table | Apply / Delete / Scale / Rollout against the real kwok cluster: the chained create-update-scale-rollout-delete workflow, the If exists and Ignore not found gates, cluster-scoped writes, the Secret leak canary in cleartext and base64 form, the RBAC denial with the limited token, and a manifest that is only a document separator refused before any write |
| [K8s Tunnel](kubernetes/k8s-tunnel/README.md) | `kubernetes/k8s-tunnel/` | Per-spec, built by `helpers/k8s-nodes.ts` | K8s multi-cluster: an Apply/Get ConfigMap round trip through an SSH tunnel to the unpublished `kwok-internal` cluster, interleaved with a second direct session to the published `kwok` cluster in one workflow |
| [K8s Remote Exec](kubernetes/k8s-remote-exec/README.md) | `kubernetes/k8s-remote-exec/` | Per-spec, built by `helpers/k8s-nodes.ts` | The K8s read Blocks inside a Remote Execution container on the real `sshd` host: Connect, Get, Events, Logs and Top reach `kwok` by its stack name and bind results materialized from the remote worker, a Secret read masks in both forms on the remote path, a Connect through the plain-HTTP path-prefixed `k8s-gateway` works, and a Connect the plugin refuses fails before any request. The write and exec Blocks ride here too: Apply, Delete, Scale and Rollout Status run inside the container in one roundtrip read back off the cluster, a Secret written twice - once from the form, once from a manifest reading a secret variable - masks in both forms on every surface the run is recorded on, the exec channel's streams and exit codes cross back intact with a cluster refusal recorded, and one file makes the round trip from the SSH host into a pod and back while an `artifact://` path on the same Block is refused before the run. Two host diagnoses ride here too: a host that prints a notice ahead of every command is never told it has no Python, and a host whose interpreter answers the probe and then cannot run the worker surfaces the host's own reason |
| [Helm](helm/helm/README.md) | `helm/helm/` | Per-spec, built by `helpers/k8s-nodes.ts` from a case table | The six Helm Blocks driving a REAL helm against the real kwok cluster and a real chart repository: the install / read / upgrade / rollback / uninstall lifecycle with the Reuse and Reset values rules and a superseded-revision read, the test hooks including a failed hook that still fills Result and Logs, Atomic removing an install that cannot come up, the chart-repository credentials and trust in all four combinations, the Uninstall options, the Blocks running on the remote execution host against its own different helm major and through an SSH tunnel to the unpublished cluster, a kubernetes profile as the only source of the session, the cluster's own impersonation refusal, a recipe authored through the live MCP endpoint compiling to the same Test a person would build, the Repository Password leak sweep, and which helm the WAVE server itself runs |
| [Block Timeout](block-settings/block-timeout/README.md) | `block-settings/block-timeout/` | Per-spec, built by `helpers/k8s-nodes.ts` from a case table | The Timeout row as a real wall-clock bound: every K8s Block (Connect, Get, Events, Logs, Top, Apply, Delete, Scale, Rollout, Exec, Script, Copy) and every Helm Block (Install, Upgrade, Rollback, Uninstall, Test, Status) is given one second against a fault-injecting cluster that holds every answer for ten, and each one dies at its typed second with the sentence that names it. A Get under Record and continue raises the same sentence, because a request timeout is a dependency failure rather than a cluster answer. Helm's Cleanup Timeout is the one row that widens the bound: with Atomic on it is added to Timeout and the message names the sum, with Atomic off it buys nothing, and a recorded Helm timeout finishes amber with Reason Timeout. Each run is held under a wall-clock ceiling the family defaults could not have met |
| [Shell Blocks](script-blocks/shell-blocks/README.md) | `script-blocks/shell-blocks/` | Per-spec JSON fixtures, one Test per case, each ending in a tokened bookend Log | Shell Script and Shell Exec: the Working Directory default and Browse into the run's artifacts, Browse and the locus badges inside a Remote Execution body, and a Shell Script there that runs on the WAVE server. Two remote cases on the real `sshd` host: a Stop during a remote block and a dropped session each leave this run's worker gone. Needs `sshd` and `http-target` |
| [Nesting](control-blocks/nesting/README.md) | `control-blocks/nesting/` | Per-cell graphs built by `helpers/nesting-graph.ts`, one Test per cell, each ending in a tokened bookend Log | Every container kind (If/Else, Switch/Case, split Assert, For, For Each, While, Wait Until, Parallel, Try/Catch, Remote Execution, Function) inside every slot kind of every container (176 placement cells): the inner sub-flow runs the expected number of times, untaken branches never run, the inner and outer `then` successors run in order, the verdict passes with no node left running and no ERROR line, a variable written at the innermost depth reads at the top, and validation agrees with the run. Needs `sshd` |
| [Profile Drives Plugin](profiles/profile-drives-plugin/README.md) | `profiles/profile-drives-plugin/` | Per-suite JSON fixtures, profiles filled or built per run | A Profile's own fields configure a real plugin and the workflow runs: an ssh profile driving `ssh-session-open` against `sshd`, an http profile driving `http-client` against `http-echo` and mutual-TLS `tls-lab`, and a kubernetes profile driving `k8s-connect` against kwok. Every plugin parameter the profile schema covers is bound to the profile, never typed into the Block. `v-profile-ssh-passphrase-functional.spec.ts` builds an ssh profile on the Profiles page with a passphrase-protected OpenSSH key, opens the session SFTP runs on from it, catches a wrong passphrase, and proves the profile Type picker and filter offer no `sftp` |
| [Ping](network-checks/ping/README.md) | `network-checks/ping/` | One fixture: a remote flow | Real ICMP echo requests on a remote host inside a Remote Execution body: the R locus badges, a compose service only the remote host resolves, the remote host's own loopback, Record and continue on the remote host, and the same Host unresolvable from WAVE. Needs `sshd` and `netcat-target`, and unprivileged ICMP open to the container's user |
| [SFTP](ssh/sftp/README.md) | `ssh/sftp/` | Per-spec JSON fixtures (one flow built on the canvas), each ending in a tokened bookend Log | The SFTP block on real OpenSSH servers: Upload, Download, List, Stats, Delete, Move and Create folder; wildcards, folder trees and merge, the Max files / Max size (MiB) refusals, read-only Test Data, a closed session and a server with no SFTP subsystem, Timeout and Stop leaving no partial file, a three-hop chain, a session through an SSH tunnel with Strict host keys, and the chrooted SFTP-only `dropzone` account. Each spec works in its own `e2e-<spec>-<uuid>` server folder and removes it. Needs `sshd` and `sshd-no-sftp`; the tunnel spec dials `sshd-no-fwd` by service name |
| [Network SSH Hosts](network/network-ssh-hosts/README.md) | `network/network-ssh-hosts/` | Four JSON fixtures (Strict, Accept New, Disabled and a palette-placed SSH Session Open) | WAVE's trusted SSH hosts list built through Settings > Network > SSH Hosts and proven by real SSH runs against `sshd`: Detect from host, Paste lines with a bad line and a changed key, trash and Mass Action Delete, Save and Cancel, Accept New first contact, the Save conflict, Lock, the Disabled default stamped into a newly placed block, the policy kept in the config file, the all-or-nothing Save, and an unreadable list stopping Strict and Accept New |
| [Network Certificates](network/network-certificates/README.md) | `network/network-certificates/` | One JSON fixture (three verify-on HTTP blocks in Try/Catch) | Certificate trust built through Settings > Network > Certificates against the tls-lab chain ports: built-in only fails, an added intermediate or root completes the chain, a block's own CA is exclusive, the Add Certificate dialog's private key and Already added states, the WAVE host's store source, and the trust line in the run console |
| [Network Certificates Consumers](network/network-certificates-consumers/README.md) | `network/network-certificates-consumers/` | One JSON fixture (PostgreSQL, SQL Server, OpenSearch, K8s Connect, Helm) | The blank-CA trust rule on every non-HTTP consumer: fails with the built-in list only, passes once the signing CAs are Additional Certificates, the trust line names the count, and PostgreSQL with TLS off makes a plain connection |
| [Network Proxy](network/network-proxy/README.md) | `network/network-proxy/` | Five JSON fixtures (HTTP routes, HTTP through the login proxy, K8s + OpenSearch, Helm, Shell Exec) | The Proxy setting built through Settings > Network > Proxy and proven by HTTP, K8s, OpenSearch and Helm runs against targets only the proxy can reach |
| [Variable Manager Panel](variables/var-manager-panel/README.md) | `variables/var-manager-panel/` | No fixture; each test seeds a blank `zz-` Test | The Variable Manager panel: renames that follow every name site, and delete dialogs that count readers and name cleared bindings |

### Import/Export Tests

API-driven tests for data import/export. Some use `fixture.json` for test data, some create data via API.

| Suite | Directory | Coverage |
|-------|-----------|----------|
| [Export and Import Secrets](import-export/export-secrets/README.md) | `import-export/export-secrets/` | A secret WAVE cannot open or a masked placeholder, brought in by any import or a backup restore, is stored null, owed, and its block sends nothing; a masked restore never replaces a stored secret |

### Dark Theme Tests

Tests of the `integration-dark` project.

| Suite | Directory | Coverage |
|-------|-----------|----------|
| OpenSearch Editor States | `opensearch/opensearch-editor-states/` | The OpenSearch query editor against the real `opensearch` service: the DQL and Query DSL modes with their coloring, keys and suggestions, the Get fields chip in each state with a failed read, the Fields popover and the field list, an unknown field, the aggregation mode of a Custom (JSON) stat, Get indexes and the field kinds Time field and Sum offer, a blank Index pattern, and the editor's size |
| SQL Editor States | `sql/sql-editor-states/` | The SQL editor on a per-run schema of 14 tables in the stack's PostgreSQL: the SQL mode footer, the Get tables row and the Tables popover, the Parameters suggestions, the two check warnings, Run and Stop on a long statement, and the Get Tables chip in each of its six states |
| SSH Hosts Page | `settings/ssh-hosts-page/` | Settings > Network > SSH Hosts and the Add Hosts dialog, with staged edits that are never saved: the Network group of the Settings nav, the Host Key Policy group and its Lock, the Trusted SSH Hosts table with its pages, search and Mass Action Delete, Detect against `sshd`, Paste lines with a bad line, and the layout in the other theme |

---

## Workflow Execution Tests

### HTTP Plugin

**Directory**: `http/http-plugin/`
**Files**: `fixture.json`, `v-plugin-http-execution.spec.ts`, `v-http-remote-proxy-choice-functional.spec.ts`

55-node workflow covering every HTTP Client parameter and output variable. HTTPS endpoints target the published `http-echo` stack service (`127.0.0.1:9449`, rewritten to the shard gateway in container mode via `injectHttp`).

**Fixture variables** (overridden at load):
- `backend_port` - backend port for the /health nodes
- `run_key` - per-run key isolating the shared service's /retry and /timeout state
- `ca_cert_pem` - WAVE Test CA PEM (`CA_CERT_PEM`) for the verify-on node

**Methods tested**: GET, POST, PUT, DELETE, PATCH, HEAD, OPTIONS

**Parameter coverage**:

| Parameter | Default | Custom |
|-----------|---------|--------|
| `url` | All nodes | - |
| `method` | GET (health, redirects, retries) | POST, PUT, DELETE, PATCH, HEAD, OPTIONS |
| `body` | GET, HEAD, OPTIONS (no body) | POST, PUT, DELETE, PATCH (JSON body) |
| `headers` | Most nodes (none) | POST (Content-Type), Multi Headers (3 custom) |
| `query_params` | Most nodes (none) | PUT (env=test), Multi Params (3 params) |
| `timeout` | 30s (most nodes) | 5s (delay), 2s (timeout), 1s (timeout no retry) |
| `verify_ssl` | true (HTTPS With CA) | false (HTTPS Skip Verify) |
| `ca_cert` | Most nodes (none) | PEM content (HTTPS With CA) |
| `allow_redirects` | true (redirect chain) | false (no redirect) |
| `max_redirects` | 10 (default) | 3 (custom), 1 (exceed, in Try/Catch) |
| `retry_count` | 0 (most) | 3 (retry), 2 (custom codes), 1 (timeout) |
| `retry_delay` | 1s (default) | 0.5s (retry) |
| `retry_backoff_factor` | 2 (default) | 1 (no exponential) |
| `retryable_status_codes` | ["502","503","504"] | ["429"] (custom) |

**Output variables**: `status_code`, `body`, `headers`, `content_type`, `response_time`, `final_url`

**Fail cases** (4, each wrapped in Try/Catch): max redirects exceeded, SSL failure, timeout no retry, connection refused.

### HTTP Block Flow

**Directory**: `http/http-plugin/`
**Files**: `flow-fixture.json`, `v-plugin-http-flow-functional.spec.ts`

Multi-node chain (REQ-3.4.1.4) run against an in-spec
recording HTTP server on an ephemeral 127.0.0.1 port (`base_url` variable
patched at import - byte-deterministic and per-spec, kept off the shared stack
by design). Proves server-side wire truth AND console evidence:

- Auth section (Bearer / Basic / API key) composes the header, arrives in clear at the server, masks everywhere in the console
- GET-with-body reaches the server (ordinary Content-Type header row allowed in text mode)
- form mode sends url-encoded pairs; multipart streams a file part from `artifact://` plus a text part; text-only multipart still carries a boundary
- literal-vs-expression map/part values: a literal `{{ }}` is sent verbatim, an expression evaluates on the wire (int arrives as its string, empty as "")
- generated body Content-Type wins over an expression-map Content-Type on the wire
- file response mode: sha256/size outputs match the served bytes, artifact listed by the session artifacts API and visible in the workbench artifacts sheet; file-mode `max_size` cap truncates to the prefix
- `max_size` (body mode) cap: exact WARN message, node passes, size output capped
- combined multiline DEBUG trace entries (connect / exchange with masked `Authorization` / timing), 1-redirect GET = 4 entries, via `data-copy-text`
- name-masking of credential-catalog headers (incl. short values) in the trace; the `headers` output keeps raw values
- dynamic-map Content-Length fails the node before sending with the exact execution-time message (caught by try-catch)
- missing file source fails the node with the exact `File not found: <source>` message (caught by try-catch)

### HTTP TLS Matrix

**Directory**: `http/http-tls/`
**Files**: `fixture-versions.json`, `fixture-ciphers.json`, `fixture-mtls.json`, `fixture-throughput.json`, `fixture-throughput-paced.json`, `v-http-tls-versions-functional.spec.ts`, `v-http-tls-ciphers-functional.spec.ts`, `v-http-tls-mtls-functional.spec.ts`, `v-http-tls-throughput-functional.spec.ts`

The versions, ciphers and mTLS specs run real handshakes against the `tls-lab` nginx service: mutual-TLS client identity across TLS 1.0-1.3, protocol-version pins vs the version-restricted listeners, cipher pin / reorder / TLS 1.3 family / explicit-zero, and HTTP/1.1 only. Dual proof: the listener JSON echoes the negotiated `ssl_protocol`/`ssl_cipher`/`client_dn`, and the DEBUG connect trace binds the same facts. The throughput spec needs no service: it runs its own TLS servers to check download speed and that the backend stays responsive during a download.

### Network Proxy

**Directory**: `network/network-proxy/`
**Files**: `fixture-http-routes.json`, `fixture-http-login.json`, `fixture-k8s-opensearch.json`, `fixture-helm.json`, `fixture-shell-env.json`, `v-network-proxy-functional.spec.ts`

Settings > Network > Proxy (REQ-4.7.14) against the `tinyproxy` pair. `v-network-proxy-functional.spec.ts` saves each proxy through the Proxy Setup page and proves the route with a run against a compose-DNS-only target that only the proxy can resolve: the HTTP block on WAVE setting and on Off, Exact and Regex entries in both list modes, the login proxy over plain HTTP and HTTPS-CONNECT with the password masked, the 407 inside a Try/Catch, K8s Connect and K8s Get against `kwok-internal`, an OpenSearch search against `opensearch`, a Helm Install from `tls-lab`, a Shell Exec that sees no proxy variable, and the setting in the stack's config file with a sealed password. Details: [network/network-proxy/README.md](network/network-proxy/README.md). The pages spec is in [the functional group](../functional/README.md#network-proxy).

**http-echo service**: The published HTTPS endpoint of the compose stack (host `127.0.0.1:9449`, HTTP health `:9450`; same image as the internal `http-target`). Endpoints: `/health`, `/echo`, `/delay/:seconds`, `/status/:code`, `/retry`, `/timeout`, `/redirect/:count`, `/redirect-to`, `/cookie`, `/secret-payload`. Serves the WAVE Test CA leaf from `simulators/https/certs/` (the image source), so `CA_CERT_PEM` verifies it. Stateful endpoints (`/retry`, `/timeout`) are keyed - always use per-run keys.

### Wait Until Control

**Directory**: `control-blocks/wait-until-control/`
**Files**: `fixture.json`, `fixture-fail-scope.json`, `v-ctrl-wait-until-functional.spec.ts`, `README.md`

Four permutations chained through their `then` lanes in one workflow, plus a second
workflow for the failing timeout (a failed wait is the whole session's outcome, so
"session not failed" and "session failed" cannot be proven in the same run).

**Real service**: the retry lanes poll `http-echo` `/retry?key=<per-test>&fail_count=N&fail_status=418`,
so a wait that passes only passes because the polled system changed its answer between rounds.

**Features**: Retry lane running once per round until the condition holds (`passed` / `elapsed`
bindings), informational timeout (block shown amber, session untouched, WARN line), failing
timeout with Fail Current Scope (block shown red, failed session, ERROR line, the flow stops at the wait), Watch mode
on an already-true condition costing less than one check interval, and a disabled wait
cascade-skipping its lane.

---

## Adding a New Integration Test

1. Create a directory for the topic under its area, `integration/<area>/<topic>/` (e.g., `integration/http/my-plugin/`). A test that needs WAVE alone goes under `functional/` instead, as [../functional/README.md](../functional/README.md) describes
2. If testing workflow execution: create `fixture.json` with the pre-built workflow
3. Create the spec file following the pattern: load fixture, import via API, run, verify logs + node statuses. Every `*.spec.ts` file under `integration/` is picked up by itself and runs in `integration-workflow`
4. Register a spec in `playwright.integration.config.ts` only when it is destructive (it changes stack-wide state, such as a DB reset): add a `'<area>/<topic>/**/*.spec.ts'` glob to `destructiveTests`, with a short comment above it. A spec that must run in the dark theme with the 30 s test and 5 s expect timeouts goes into `darkTests` by its path
5. Do NOT add the test to `playwright.config.ts` or `playwright.functional.config.ts` - integration tests are separate
6. Update this README with the new suite's entry
