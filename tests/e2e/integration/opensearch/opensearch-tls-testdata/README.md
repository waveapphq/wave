# V-OPENSEARCH-TLS-TESTDATA: OpenSearch TLS files from Test Data and artifacts

CA Certificate, Client Certificate and Client Key of an OpenSearch Block take a
`testdata://` or an `artifact://` file, in a run and in Get fields
(REQ-4.5.16).

## Prerequisites

- The real-service stack (`tests/e2e/services/README.md`): `opensearch`, which logs
  the tls-lab client certificate in, and `sshd` for the remote part.
- The spec makes its own index `wave-e2e-<token>-tls-files` and deletes it.
- The shared parts are in `sql/sql-tls-testdata/tls-files.ts`.

## Execution steps

1. Run `./scripts/e2e/e2e-targeted-local.sh integration/opensearch/opensearch-tls-testdata/v-opensearch-tls-testdata.spec.ts`.
2. Get fields, with no run before it: on the Block that names Test Data files, then
   on the one whose CA is missing.
3. `fixture.json`: the run copies the three files to the artifacts, then one Block
   names all three as `testdata://`, one as `artifact://`, and three name
   `testdata://missing.pem` in one row each. Get fields follows on the artifact
   Block.
4. `fixture-remote.json`: three Blocks inside a Remote Execution body name a file
   of WAVE, one row each.

## Validation criteria

- No Block holds a password, so a passing Search proves all three files were read;
  both file Blocks find the six ERROR documents, and the counts reach a downstream
  Log.
- Get fields loads for both schemes.
- A missing file: `testdata file not found: testdata://missing.pem`, in the Block's
  Error and in Get fields.
- Remote Execution:
  `testdata:// paths are not available on the remote host - use an absolute or relative path on the remote host`,
  and the same for `artifact://`.
