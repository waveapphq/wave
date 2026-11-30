# V-IMPORT-FOREIGN-SECRETS and V-IMPORT-MASKED-SECRETS: secrets an import cannot keep

`v-import-foreign-secrets-functional.spec.ts` and `v-import-masked-secrets-functional.spec.ts`
bring in a secret WAVE cannot open (sealed by another WAVE) or the `********` a masked export
leaves, at every place a secret lives: a Test variable, a Variable Setter secret literal, an HTTP
basic password, a Suite variable, a Regression variable, a System variable, an HTTP profile
password, a library Function workflow secret, and all of them by a backup restore. The legs live
in `import-secrets-harness.ts`. REQ-4.5.19, REQ-3.1.3.20, REQ-3.1.3.21; EXPORT-5, EXPORT-7.

The per-export Secret values choice (V-EXPORT-SECRETS) is in
`functional/import-export/export-secrets/README.md`.

## Prerequisites

- Backend + frontend running, the shared stack's `http-echo` service up.
- No seed script: each leg seeds its entity with a real secret through the API, exports it masked
  or encrypted (envelopes swapped for a foreign one), deletes it and imports the file through the
  UI; the restore legs cut a fresh backup archive to their own members. Everything is deleted after.

## Steps

1. Import the file through the list page's Import dialog (Tests, Suites, Regressions, Profiles,
   Functions, System Variables) or restore the archive on the Backup page.
2. Read the stored value (plaintext export, and the null look on the Variable Manager, Suite,
   Regression and System Variables lists).
3. Run the Test, Suite or Regression; the block reading the secret sits in a Try/Catch and an
   http-echo `/retry` probe with the run's key follows it.
4. Read the run's failure report through MCP `get_failure_report`.

## Validation

- The secret is stored null and stays secret.
- The block that reads it fails before sending and names the null setting; the probe answers
  attempt 1, so nothing was sent.
- The failure report lists it as owed ("Secret variable '<name>' holds no value", "Secret field
  '<field>' holds no value").
- A masked archive restored with Overwrite over the stored secrets keeps every real secret.
