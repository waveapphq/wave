# Python Block - integration E2E

End-to-end proof that the Python block works the way an author sees it on a real
remote host (REQ-3.4.1.2, REQ-3.4.1.3, REQ-3.1.3.5, REQ-3.4.3.11; PYRUN-2, PYRUN-3,
PYRUN-5 to PYRUN-8, PYRUN-11, PYRUN-12, SHRUN-12). The specs that need no service are in
`functional/script-blocks/python-block/`.

The spec imports its own Tests from the JSON fixtures in this folder and deletes them
in `afterAll`. Markers a script prints are assembled from parts inside the script,
because the DEBUG `Inputs:` echo carries the script source and would otherwise satisfy
an assertion by itself.

## Prerequisites

- Backend and frontend running on the worker's stack ports, and the shared
  execution environment (`ensureEnvironment` creates it if absent).
- The `sshd` service of the real-service stack (`tests/e2e/services/README.md`). It
  ships the `python3` the spec runs the script under; the spec never hardcodes a
  version.
- The Remote Execution container, brought up the way
  `tests/e2e/integration/data-blocks/file-io-remote/README.md` describes.

## Steps

```bash
# All specs, from the root of the clone
./scripts/gate/15-playwright.sh full

# One spec, from the root of the clone
./scripts/e2e/e2e-targeted-local.sh integration/script-blocks/python-block/v-plugin-python-remote-functional.spec.ts
```

The suite runs inside the containerized Playwright CI
(`./scripts/gate/15-playwright.sh full`), in the `integration-workflow` project.

## Validation

| Spec | Fixture | What it proves |
|------|---------|----------------|
| `v-plugin-python-remote-functional` | `fixture-remote.json`, `fixture-remote-refusals.json`, `fixture-remote-secret.json`, `testdata-remote/` | Inside a Remote Execution body against the real `sshd` host: a `testdata://` script is read on WAVE and shipped, a helper module beside it imports by name, the host's own `python3` runs it, typed exports come back, log lines arrive when the block ends, a plain path resolves on the host, the start line says the remote host, an empty Working Directory starts in the remote host's temp folder (`os.getcwd()` equals `tempfile.gettempdir()`), `sys.exit("text")` reads its text, and the worker's `/tmp/wave-worker-*` scratch dir, which held the script, is gone from the host after the run. A missing interpreter reads `Interpreter not found on the remote host: nosuchpython`, a `testdata://` Working Directory is refused with `testdata:// paths are not available on the remote host - use an absolute or relative path on the remote host`, and a secret Stdout or Stderr never reaches the console, the WS stream or a failure message |

## Typed exports and folder variables on a remote host

| Spec | Fixture | What it proves |
|------|---------|----------------|
| `python-remote-typed-exports` | `fixture-remote-typed-exports.json` | The same two Python Blocks on WAVE and on `sshd`, under Record and continue, set a number-typed export to text: both places fail with `Script variable 'count' is not a valid integer` and `Script variable 'ratio' is not a valid float`, reason OutputVariable, and the bound integer keeps its value |
| `python-remote-folder-vars` | `fixture-remote-folder-vars.json` | The same Python Block reads `WAVE_TESTDATA_DIR` and `WAVE_ARTIFACTS_DIR` with `os.environ.get`: both are set on WAVE and both read None on `sshd`, and the Block passes in both places |
