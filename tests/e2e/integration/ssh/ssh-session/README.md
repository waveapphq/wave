# V-PLUGIN-SSH-SESSION-FUNCTIONAL: SSH Session Trio + Auth Matrix

End-to-end proof that the SSH Session Open / Execute / Close plugins work against
real OpenSSH hosts (real-service harness, REQ-3.4.1.3 / REQ-5.1.5).

## Prerequisites

- The real-service stack must be running (`scripts/e2e/e2e-stack.sh up --wait`; started
  automatically by `scripts/e2e/e2e-targeted-local.sh` for targeted runs and by
  `15-playwright.sh` for the gate). See `tests/e2e/services/README.md` - user `wave`, password
  `wave-secret`, main host :9445, nested jump host reachable only in-stack.
- Strict host-key tests rely on WAVE's trusted SSH hosts list, never the
  account's `~/.ssh/known_hosts`. `setup/global-setup.ts` seeds it on every
  backend through `resetNetworkSettings`
  (`helpers/network-settings.ts`): the committed host key for :9445, a WRONG key
  for :9448, the host key for the tunnel far host `sshd` port 22, nothing for
  :9447. The auth spec calls the same helper before and after its test, so
  :9447 is untrusted when it runs.
- Fixtures are imported via `POST /tests` and validated via
  `POST /tests/{id}/validate?context=run` (zero errors) before the run. SSH hosts
  carry the `127.0.0.1` sentinel, rewritten by `injectServiceHost`.

## Specs

### v-plugin-ssh-session-functional.spec.ts (`fixture.json`)

1. Import, validate, open in the workbench, select the shared E2E environment, Run.

- **Session outcome:** passed (the only node failure is caught by Try/Catch).
- **Open A (direct):** `A opened connected=True hop=1`, server banner (`SSH-2.0`).
- **Execute:** `A exec stdout=hello-from-a code=0`.
- **Non-zero exit:** real shell `echo failing with 3 >&2; exit 3` ->
  `A fail code=3 stderr=failing with 3` (exit returned, not raised).
- **Unknown command:** real shell 127 - `A 127 code=127` with `command not found`.
- **Chain (2 hops):** `B opened connected=True hop=2` through A to the nested
  host; `B exec stdout=hello-from-b-from-nested-host` proves the command really
  ran on `nested-host` (unreachable directly - see ssh-session-via-parent).
- **Cascade close + Connected flip:** closing A reports two `ssh_session_` ids and
  both bound Connected variables read `a_conn=False b_conn=False`.
- **Closed-session raise:** exec on the closed session is caught -
  `exec-after-close-caught` + `not found or already closed`.

### v-plugin-ssh-session-auth.spec.ts (`fixture-auth.json`)

Auth + host-key policy matrix in one run (the client private key is injected
from the committed `services/sshd/keys/client_ed25519` at import):

- **Password auth:** `auth-pw connected=True`.
- **Key auth:** `auth-key connected=True` (committed client keypair).
- **Strict + trusted correct key (:9445):** `strict-ok connected=True`.
- **Strict + wrong trusted key (:9448):** caught - `strict-wrong-caught conn=False`;
  the plugin's exact refusal `SSH host key verification failed for <host>:9448:
  the host offered a key that differs from the one in WAVE's trusted hosts list.
  Check Settings > Network > SSH Hosts` is the engine's caught line
  (`Try-path error caught: <refusal>`) and is in the bound error output
  (readable post-try/catch).
- **accept-new (:9447, untrusted):** `accept-new connected=True` - genuine first
  contact: before the run the list holds only the three stack hosts, after it
  also `<host>` port 9447 ED25519 with the host key's SHA256 fingerprint.
- **disabled (:9447):** `hkv-disabled connected=True`.
