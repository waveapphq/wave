# V-HTTP-TLS-TESTDATA: HTTP TLS files from Test Data and artifacts

CA Certificate, Client Certificate and Client Key of an HTTP Block take a
`testdata://` or an `artifact://` file (REQ-4.5.16).

## Prerequisites

- The real-service stack (`tests/e2e/services/README.md`): the `tls-lab` listener
  9451, which requires a client certificate and names it in its answer, and `sshd`
  for the remote part.
- The shared parts are in `sql/sql-tls-testdata/tls-files.ts`.

## Execution steps

1. Run `./scripts/e2e/e2e-targeted-local.sh integration/http/http-tls-testdata/v-http-tls-testdata.spec.ts`.
2. `fixture.json`: the run copies the three files to the artifacts, then one Block
   names all three as `testdata://`, one as `artifact://`, and three name
   `testdata://missing.pem` in one row each. Each Block has its own Try / Catch.
3. `fixture-remote.json`: three Blocks inside a Remote Execution body name a file
   of WAVE, one row each.

## Validation criteria

- Both file Blocks answer 200, and the answer names `wave-e2e-client`; the status
  codes reach a downstream Log.
- A missing file fails its Block with
  `testdata file not found: testdata://missing.pem`; no answer arrives.
- Remote Execution:
  `testdata:// paths are not available on the remote host - use an absolute or relative path on the remote host`,
  and the same for `artifact://`.
