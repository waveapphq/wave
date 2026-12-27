# V-SQL-TLS-TESTDATA: SQL TLS files from Test Data and artifacts

CA Certificate, Client Certificate and Client Key of a SQL Block take a
`testdata://` or an `artifact://` file, in a run and in Get Tables
(REQ-4.5.16).

## Prerequisites

- The real-service stack (`tests/e2e/services/README.md`): `postgres`, which
  verifies the tls-lab client certificate, and `sshd` for the remote part.
- `tls-files.ts` holds the parts this spec shares with
  `opensearch/opensearch-tls-testdata/` and `http/http-tls-testdata/`: it uploads
  `ca.pem`, `client.crt` and `client.key` to the Test's Test Data.

## Execution steps

1. Run `./scripts/e2e/e2e-targeted-local.sh integration/sql/sql-tls-testdata/v-sql-tls-testdata.spec.ts`.
2. Get Tables, with no run before it: on the Block that names Test Data files,
   then on the one whose CA is missing.
3. `fixture.json`: the run copies the three files to the artifacts, then one Block
   names all three as `testdata://`, one as `artifact://`, and three name
   `testdata://missing.pem` in one row each. Get Tables follows on the artifact
   Block.
4. `fixture-remote.json`: three Blocks inside a Remote Execution body name a file
   of WAVE, one row each.

## Validation criteria

- Both file Blocks succeed, and PostgreSQL reports a TLS session with the client
  certificate `CN=wave-e2e-client`; the outputs reach a downstream Log.
- Get Tables loads for both schemes.
- A missing file: `testdata file not found: testdata://missing.pem`, in the Block's
  Error and in Get Tables.
- Remote Execution:
  `testdata:// paths are not available on the remote host - use an absolute or relative path on the remote host`,
  and the same for `artifact://`.
