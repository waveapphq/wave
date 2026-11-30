# Proxy pages: `v-network-proxy-pages-functional.spec.ts`

Guards what the two pages Settings > Network > Proxy > Setup and Blocks do by
themselves, with no request sent through a proxy: the checks while typing, what a
Save keeps and discards, the open state of the Blocks sections, the messages a
screen reader hears and where keyboard focus lands (NET-1, NET-10, NET-11, SHELL-9,
SHELL-10, MCP-7; REQ-4.7.14, REQ-4.7.16, REQ-5.2.1.50, REQ-3.1.3.5).

The route through a proxy, proved with runs, is in
`integration/network/network-proxy/README.md`.

The `functional-workflow` project of `playwright.functional.config.ts` picks the
spec up from its folder.

## Prerequisites

- Backend and frontend running on the worker's stack ports. No compose service is
  used: the proxy address and login are only saved and read back, never dialed.
- The backend runs with no `HTTPS_PROXY`, `HTTP_PROXY` or `NO_PROXY` variable, as
  every containerized run does. Test 1 checks this first.
- `resetNetworkSettings` (`tests/e2e/helpers/network-settings.ts`) runs before and
  after every test, so each test starts with the proxy off and leaves it off. The
  tests run in series.
- Tests 9 to 12 start from a saved Custom proxy seeded through
  `PATCH /network/proxy`: `HTTP_TARGET_HOST`, `PROXY_AUTH_PORT`, `PROXY_AUTH_USER`,
  `PROXY_AUTH_SECRET`, "Only the addresses in the list" with the one entry
  `https://intranet.example.test`, and the local addresses switch on. Every saved
  proxy of this spec uses "Only" with a reserved `*.example.test` name, so no real
  address of the stack is ever routed through it.
- Tests 7 and 8 read the stack's own config file (path from `GET /server/status`).

## Steps

1. Run `./scripts/e2e/e2e-targeted-local.sh functional/network/network-proxy/v-network-proxy-pages-functional.spec.ts`.
2. Test 1: open Proxy Setup, turn "Use a proxy" on, choose Custom, type an address
   and a port, choose "WAVE host's settings" again, press Cancel.
3. Test 2: Custom with an address and a port; add `https://intranet.example.test`,
   choose "Only the addresses in the list"; add the same address as row 2, change
   it to `https://wiki.example.test:8443`, add a trailing slash, remove it; Save
   and reload.
4. Test 3: Custom with an address and a port; choose "Only the addresses in the
   list", then "All addresses except the list", then "Only" again and add one
   address; Save.
5. Test 4: Custom with an address, a port and one listed address; type `wave:admin`
   as Username, then `wave`; Save.
6. Test 5: open Proxy Blocks; click the "Not applicable" header twice.
7. Test 6: open Proxy Blocks, close "Blocks that use this proxy" and open "Not
   applicable"; go to General and back, to Dashboard and back, reload; close
   "Blocks that do not use this proxy" and reload; open the page in a new browser
   context.
8. Test 7: save Custom with the login proxy, its username and password, one "Only"
   address and the local addresses switch; turn "Use a proxy" off, Save, reload;
   turn it on, choose Custom, type an address, then a port.
9. Test 8: turn the proxy on, choose Custom, type `http://proxy` as the address;
   turn the proxy off, Save; turn it on and choose Custom.
10. Test 9: on the seeded proxy choose "WAVE host's settings"; then ask
    `POST /network/proxy/validate` with that source alone, with that source plus
    bad Custom values, and with Custom plus the same bad values; send the refused
    `PATCH`.
11. Test 10: on the seeded proxy type `http://proxy` as the address, then `12`
    after it; add a trailing slash to the list entry, then `ab` after it; put the
    saved address back, then the saved entry.
12. Test 11, keyboard only on the seeded proxy: Tab to the masked Password, Enter,
    Escape; Enter, Tab to Cancel, Enter; Enter, Tab to "Delete & Edit", Enter; type
    a password; Cancel on the page.
13. Test 12 on the seeded proxy: click into Username, open the question from the
    masked Password with a dispatched click (it moves no focus, as a click on a
    button does in WebKit), click Cancel; click into Username, open the question
    the same way, click "Delete & Edit", type a password.

## Validation

- **Test 1:** the three variables read "Not set"; the one message on the page is
  `This WAVE host has no HTTPS_PROXY or HTTP_PROXY set: choose Custom or turn the proxy off`,
  it is the description of the Source control and its line sits under the control;
  Save is disabled. Custom with no address shows the two "required" messages and
  with an address and a port enables Save; the WAVE host chosen again brings the
  message back and disables Save. `GET /network/proxy` still answers the defaults,
  and `PATCH /network/proxy` with that source answers 400 with the same text.
- **Test 2:** row 2 with the address of row 1 shows `The same address as entry 1`
  under row 2 only, marked `aria-invalid`, Save disabled; another address enables
  Save. The trailing slash shows `Remove everything after the host and port` under
  row 2, Save disabled; without it Save is enabled. After Save the API holds both
  entries in order and a reload shows them.
- **Test 3:** "Only" with no row shows
  `Add at least one address, or choose "All addresses except the list"` under "Use
  the proxy for", Save disabled; the other mode enables Save; "Only" with one
  address enables Save and the API holds `list_mode: only` with that entry.
- **Test 4:** `Username must not contain a colon` shows under Username, marked
  `aria-invalid`, Save disabled; `wave` is saved; a `PATCH` with the colon answers
  400 with the same text and the saved name stays.
- **Test 5:** the page has its title and no Cancel or Save. "Blocks that use this
  proxy" shows the groups Network, Database, Kubernetes, Helm with HTTP alone under
  Network; "Blocks that do not use this proxy" shows System with Shell Script,
  Shell Exec, Python. "Not applicable" shows no block until its header is clicked,
  then Network (Ping, Netcat), Remote, Database, System, Data. Each section holds
  as many blocks as `GET /network/proxy/blocks` lists for it, and no block shows
  twice.
- **Test 6:** after each of the three ways back the headers carry `aria-expanded`
  false / true / true and only the open sections show blocks; with the middle
  section closed a reload gives false / false / true; the new browser context gives
  true / true / false.
- **Test 7:** after the first Save the API holds every typed value with
  `password_set: true`, the Password row shows the masked field, and the proxy part
  of the config file holds the entry and a sealed password, never the typed one.
  After "off" and Save the API answers the defaults and the proxy part of the
  config file is exactly what it was before the first Save. Turned on again the
  source is "WAVE host's settings"; under Custom the address, port and username are
  empty, there is no masked field, the mode is "All addresses except the list", the
  list has no row and the local addresses switch is off. Save stays disabled with
  the two "required" messages, then with the Port one, and is enabled once both are
  typed.
- **Test 8:** `http://proxy` shows
  `IP or Hostname must be an IP address or a host name, with no protocol and no port`
  and Save is disabled; with the proxy turned off no message shows and Save is
  enabled; after Save the API answers the defaults, the config file does not hold
  `http://proxy`, and Custom shows an empty address.
- **Test 9:** the page shows the seeded values; with "WAVE host's settings" the
  Custom rows are gone, the one message is the missing-variable text under Source
  and Save is disabled. The check answers that one problem for the source alone
  and for the source plus bad Custom values; with Custom the same values give the
  address, port, username and list problems in that order. The refused `PATCH`
  answers 400 and the API still holds the seeded proxy. This stack's backend has no
  proxy variable, so the saved result of that choice is proven by the backend unit
  tests, not here.
- **Test 10:** before any message the region beside IP or Hostname and the one
  beside entry 1 are on the page with `aria-live="polite"` and no text. The message
  arrives inside that same region, its id is the field's `aria-describedby`, the
  field is `aria-invalid`, and nothing on the page is an alert. After two more
  characters with the same message the region has had no further change. A
  corrected field empties the same region.
- **Test 11:** after Escape and after Cancel the masked Password holds focus and
  Cancel and Save stay disabled. After "Delete & Edit" the empty Password input
  holds focus, the typed keys are its value and Username is unchanged. The API
  still holds the saved password, and Cancel on the page brings the masked field
  back.
- **Test 12:** after Cancel focus is on the masked Password, not in Username.
  After "Delete & Edit" focus is in Password, the typed keys are its value and
  Username is unchanged. The API still holds the saved password.
