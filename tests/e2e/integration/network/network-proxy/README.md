# Settings > Network > Proxy

The Proxy setting (REQ-4.7.14) sends the web requests made from the WAVE host
through a proxy. `v-network-proxy-functional.spec.ts` saves each proxy through
Settings > Network > Proxy > Setup and proves the route with a run: every
target is a compose DNS name that only the proxy can resolve, so an answer
from it came through the proxy and a name resolution failure is a direct
connection.

| Case id | Spec | Fixture | Proves |
|---------|------|---------|--------|
| V-NET-PROXY-FUNCTIONAL, HTTP routes | `v-network-proxy-functional.spec.ts` | `fixture-http-routes.json` | The HTTP block on WAVE setting goes through the open proxy and on Off connects directly; an Exact and a Regex entry in "All addresses except the list" connect directly; "Only the addresses in the list" sends the listed address alone through the proxy |
| V-NET-PROXY-FUNCTIONAL, login proxy | same | `fixture-http-login.json` | The saved Username and Password get 200 over plain HTTP and over HTTPS, the password stays masked and out of the console; a wrong password and a removed password get the 407 text inside a Try/Catch |
| V-NET-PROXY-FUNCTIONAL, K8s and OpenSearch | same | `fixture-k8s-opensearch.json` | K8s Connect, K8s Get and an OpenSearch search reach their target only while the list sends it through the proxy |
| V-NET-PROXY-FUNCTIONAL, Helm | same | `fixture-helm.json` | Helm Install deploys a chart from the proxy-only chart repository on the proxy-only cluster, and cannot fetch the chart once the repository leaves the list |
| V-NET-PROXY-FUNCTIONAL, Shell Exec and config file | same | `fixture-shell-env.json` | A Shell Exec sees no proxy variable while the Custom proxy is on; the stack's config file holds the setting with a sealed password |

The `integration-workflow` project of `playwright.integration.config.ts` picks
the spec up from its folder. The five tests run in
series, because the Proxy setting is shared by everything that runs against the
same backend.

The behavior of the two pages that needs no request to travel (the checks while
typing, what a Save keeps, the remembered sections, announced messages and
keyboard focus) is in
`functional/network/network-proxy/v-network-proxy-pages-functional.spec.ts`,
described in `functional/network/network-proxy/README.md`.

## Prerequisites

- Backend and frontend running, and the shared execution environment
  (`ensureEnvironment` creates it if absent). The backend has no
  `HTTPS_PROXY`, `HTTP_PROXY` or `NO_PROXY` of its own (the last test checks
  this over `GET /network/proxy`).
- The real-service stack (see `tests/e2e/services/README.md`): `http-proxy`
  (9458, open), `http-proxy-auth` (9459, login `wave` / `proxy-secret`),
  `http-target`, `tls-lab`, `kwok-internal` and `opensearch`. helm must be on
  the PATH of the machine the backend runs on (the E2E runner image carries
  it).

  ```bash
  ./scripts/e2e/e2e-stack.sh up --wait http-proxy http-proxy-auth http-target tls-lab kwok-internal opensearch
  ```

- The proxies are dialed at `HTTP_TARGET_HOST`. The proxy-only targets are
  `http-target` (9444 plain, 9443 HTTPS), `tls-lab` (9463, the chart
  repository), `kwok-internal` (6443) and `opensearch` (9200); they are the
  compose service names the proxies resolve, so no fixture address is
  rewritten.
- The fixtures store no secret: the spec fills the WAVE Test CA, the kwok
  token and CA and the OpenSearch password from `helpers/config.ts`, and
  checks every block address against the same constants. `__TOKEN__` names
  the run's OpenSearch index (`wave-e2e-<token>-proxy`, seeded with the ten
  F-LOGS documents through the published port and deleted afterwards).
  `__NAMESPACE__` and `__RELEASE__` are new for each Helm run; the workflow
  creates and removes both on `kwok-internal` itself.
- Retry Count is 0 on every HTTP block, so a failing leg fails at once.
- `resetNetworkSettings` runs before and after every test: each test starts
  and ends with the proxy off.

## Steps

Every proxy change goes through the page: open
`/settings/network/proxy/setup`, edit, press Save, and read
`GET /network/proxy` back. Every run imports the fixture as a new test via
`POST /tests` (no repairs), confirms `POST /tests/{id}/validate?context=run`
reports zero errors, opens it in the workbench, sets the console to DEBUG
(the proxy line is a DEBUG line), picks the shared environment, presses Run
and waits for the run to pass and for the bookend line. The console is read
from its copy text (full source column), the outputs from the session
variables.

1. **HTTP routes.** Turn "Use a proxy" on, choose Custom, type the address
   and 9458, Save, run. Add an Exact entry `http://http-target:9444` and a
   Regex entry `^https://HTTP-TARGET(:\d+)?$`, Save, run. Choose "Only the
   addresses in the list" with the Exact entry alone, Save, run.
2. **Login proxy.** Custom with 9459, Username `wave`, Password
   `proxy-secret`, "Only the addresses in the list" with both `http-target`
   addresses, Save, reload the page, run. On the masked Password press
   "Delete & Edit", type a wrong password, Save, run. "Delete & Edit" again,
   Save with the field empty, run.
3. **K8s and OpenSearch.** Seed the index. Custom with 9458 and "Only the
   addresses in the list" holding `https://kwok-internal:6443`, Save, run.
   Replace the entry with the Regex `^https://opensearch:9200$`, Save, run.
4. **Helm.** Custom with 9458 and "Only the addresses in the list" holding
   `https://kwok-internal:6443` and `http://tls-lab:9463`, Save, run. Remove
   the chart repository entry, Save, run with new names.
5. **Shell Exec and config file.** Custom with 9459, the login, "Only the
   addresses in the list" with an Exact and a Regex entry, "Use the proxy for
   local addresses too" on, Save. Read the config file whose path
   `GET /server/status` reports as `config_file`. Run.

## Validation

- **Proxy line:** every block whose request went through the proxy writes
  `Using the proxy {host}:{port}` exactly once, at DEBUG, from its own source;
  no other block writes one. Each run's list of these lines is compared
  whole.
- **A direct connection** to a proxy-only name fails with
  `[Errno -2] Name or service not known` or
  `[Errno -3] Temporary failure in name resolution` (the resolver's answer
  differs by host).
- **HTTP routes, empty list:** WAVE setting gets 200 and the body
  `{"status":"healthy","port":9443}` from `http://http-target:9444/api`, 200
  from `http://tls-lab:9463/index.yaml`, and 200 from
  `https://http-target:9443/echo`, whose echo names the host
  `http-target:9443`; three proxy lines. The block on Off fails directly:
  the Try/Catch catches it, the catch branch logs `route-off caught`, the
  block shows `data-execution-status="failed"`.
- **HTTP routes, Exact and Regex in "All addresses except the list":** the
  plain block (Exact) and the HTTPS block (Regex, typed in capitals) fail
  directly; the chart repository, not in the list, still answers 200 with the
  one proxy line of the run.
- **HTTP routes, "Only the addresses in the list":** the plain block answers
  200 with the one proxy line; the chart repository and the HTTPS port of the
  same host fail directly.
- **Login proxy, right login:** 200 over plain HTTP and over HTTPS, the
  echoed request carries no `proxy-authorization` header, one
  `Using the proxy {host}:9459` line per block. After Save and after a reload
  the Password row holds the masked button "Password: Edit protected value" and no
  input; `GET /network/proxy` answers `password_set: true` and no password;
  the config file holds `password: wave:enc:v1:...` and no `proxy-secret`.
  Neither `proxy-secret` nor its Basic value is in any rendered console line
  or in the copied log text.
- **Login proxy, wrong password and removed password:** both blocks fail with
  `Proxy {host}:9459 refused the connection to http-target:9444: 407 Proxy Authentication Required`
  (9443 for HTTPS). For each: the ERROR line `Block '{name}' failed: {text}`,
  the WARN line `Try-path error caught: {text}`, the catch-branch line
  `login-plain caught` / `login-tls caught`, the Log line that prints the
  caught message, `data-execution-status="failed"` on the HTTP block, success
  on the Try/Catch and on the Log blocks, no proxy line, and a passed run.
  After the removal `password_set` is false and the config file holds
  `password: null`.
- **K8s and OpenSearch, the cluster in the list:** K8s Connect reads a
  `v1.33` version, K8s Get reads the one Namespace `default`, each with one
  proxy line; the search records Reason `Unreachable` and
  `Could not connect to OpenSearch at opensearch:9200: {name failure}`, Total
  results 0, the WARN `Search failed (Unreachable): {error}`, amber.
- **K8s and OpenSearch, the search in the list:** the search finds the 6
  ERROR documents with one proxy line; K8s Connect fails with
  `Could not read the Kubernetes version from https://kwok-internal:6443: Could not connect to the Kubernetes API at https://kwok-internal:6443: {name failure}`,
  caught by its Try/Catch, and K8s Get never runs.
- **Helm, both addresses in the list:** the release row reads `deployed`,
  chart `wave-demo-0.1.0`, revision 1, in the run's namespace; the console
  carries `Installed release '{release}' as revision 1` and
  `Uninstalled release '{release}'`; the K8s Delete removes 1 namespace; one
  proxy line each from K8s Connect, Helm Install, Helm Uninstall and K8s
  Delete.
- **Helm, the cluster alone in the list:** Helm Install records Success
  false, Reason `Unreachable` and helm's own text
  `INSTALLATION FAILED: ... Get "http://tls-lab:9463/index.yaml": dial tcp: lookup tls-lab ...`,
  an empty Status and the release table with no row, amber.
- **Shell Exec:** the HTTP block of the same run answers 200 through the
  login proxy; the `env` output holds `PATH`, no variable whose name contains
  `proxy`, and no `proxy-secret`; the only proxy line is the HTTP block's.
- **Config file:** `network.proxy` holds `enabled: true`, `source: custom`,
  the host, `port: 9459`, `username: wave`, `list_mode: only`,
  `proxy_local_addresses: true`, both entries with their kind and address,
  and a sealed `password`; the file holds `proxy-secret` nowhere.

## IPv6 target through the proxy - `proxy-ipv6-target.spec.ts`

Proves an IPv6 target URL is written in brackets to the proxy (REQ-3.4.3.9). The spec
starts a recording proxy and a TLS server of its own, both on 127.0.0.1, so no IPv6 route is
needed: the proxy answers a plain request itself and tunnels every CONNECT to the TLS server,
whatever address it names. It saves a Custom proxy over `PATCH /network/proxy` ("Only the
addresses in the list" with the two `[::1]` origins, local addresses included) and reads it
back; `resetNetworkSettings` runs before and after the test. `fixture-ipv6-target.json` holds
one plain HTTP and one HTTPS Block on WAVE setting.

Validation: the proxy read `CONNECT [::1]:<port> HTTP/1.1` with `Host: [::1]:<port>`, and
`GET http://[::1]:<port>/ipv6-plain HTTP/1.1` with `Host: [::1]:<port>`; both Blocks pass with
the answer that came through the proxy.
