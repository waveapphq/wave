# V-EXPORT-SECRETS: per-export Secret values choice

`v-export-secrets-functional.spec.ts`.
Verify the shared "Secret values" picker (Mask / Keep encrypted / Decrypt) drives
the emitted secret form on real exports, that the functions and global-variable
surfaces carry the mode, and that importing a foreign-encrypted secret warns per
entity without blocking the import. REQ-4.5.1, REQ-5.2.4.9.

The specs of the secrets an import cannot keep need a service and are in
`integration/import-export/export-secrets/README.md`.

## Prerequisites

- Backend + frontend running (a dev secret encryption key is provisioned). The spec
  needs no service.
- No seed script: each test self-seeds via `POST /tests`, `POST /functions`, and
  `POST /variables/system`, then cleans up.

## Steps

1. Tests: create a test with a secret + plain variable, open its export dialog on
   `/tests`, and download in each of the three modes (JSON format).
2. Functions: create a library function, open its export dialog on `/functions`.
3. Global variables: set a secret + plain GV, export via the API in encrypted mode.
4. Import: upload a GV file whose secret is a `wave:enc:v1:` envelope this instance
   cannot decrypt, through the System Variables import dialog.

## Validation

- **Mask:** exported `secret_var.value` is `********` with `masked: true`; the raw
  value appears nowhere.
- **Keep encrypted:** `secret_var.value` is a `wave:enc:v1:` envelope, never the raw
  value, and carries no `masked` flag.
- **Decrypt:** the amber plaintext warning is shown before download; the exported
  `secret_var.value` is the real cleartext value.
- **Functions dialog:** the export dialog shows the Secret values picker with three
  options (Mask / Keep encrypted / Decrypt) and Mask selected by default. The
  functions payload transform (all modes + version history) is unit-covered in
  `backend/tests/functions/test_import_export_export.py`.
- **Global variables encrypted:** `gv_secret.value` is a `wave:enc:v1:` envelope;
  the plain GV stays cleartext.
- **Foreign import warning:** the review step shows the per-secret warning
  "Secret '<name>' is encrypted by another WAVE instance and cannot be decrypted
  here; re-enter it after import"; the import still completes and the imported
  secret is stored null and stays secret (an encrypted export reads null).
