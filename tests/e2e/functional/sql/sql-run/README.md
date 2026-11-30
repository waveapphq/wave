# SQL block: Run SQL functional suite

One spec proves the SQL block's Run SQL operation on SQLite, which needs no
service. The specs that run it against the real databases of the E2E stack are in
`integration/sql/sql-run/`.

| Case id | Spec | Fixture | Proves |
|---------|------|---------|--------|
| V-PLUGIN-SQL-SQLITE-FUNCTIONAL | `v-plugin-sql-sqlite-functional.spec.ts` | `fixture-sqlite.json`, `fixture-sqlite-missing-testdata.json` | SQLite on WAVE's bundled build: the Connect timeout as the busy timeout, the script's own BEGIN / ROLLBACK, Max rows followed by a DELETE, Timeout on an endless query, a File in a folder that is not there, placeholders with no value, `CREATE VIRTUAL TABLE`, the refused Driver option `isolation_level`, a read-only `testdata://` database, and a `testdata://` name that is not there under Record and continue and under Fail the block (REQ-3.4.1.19) |

## V-PLUGIN-SQL-SQLITE-FUNCTIONAL

SQLite on WAVE's bundled build (REQ-3.4.1.19, REQ-3.4.1.6; SQL-2 to SQL-5,
SQL-8, SQL-9). Spec: `v-plugin-sql-sqlite-functional.spec.ts`; fixtures:
`fixture-sqlite.json` (every case chained in one run) and
`fixture-sqlite-missing-testdata.json` (two blocks whose File names a Test
Data database that is not there: one under Record and continue, then one under
Fail the block, which ends that run).

### Prerequisites

- Backend and frontend running, and the shared execution environment
  (`ensureEnvironment` creates it if absent). No stack service: SQLite is a
  file.
- The read-write file is `artifact://sqlite-<token>.db`, in the workbench
  session's artifacts, which clearing the session removes.
- The read-only database is built by the spec with Node's own `node:sqlite`
  (table `readonly_items`, three rows) in a folder of its own under the temp
  folder, uploaded to the Test's Test Data as `sqlite-readonly.db`, and the
  folder is removed.
- Every block that must fail is under Record and continue, so each Reason and
  Error is read from the block's outputs and the next block runs. The one
  exception is the last SQL block of the second Test, under Fail the block.

### Steps

1. Run `./scripts/e2e/e2e-targeted-local.sh functional/sql/sql-run/v-plugin-sql-sqlite-functional.spec.ts`.
2. The spec replaces the token, imports the fixture via `POST /tests` (no
   repairs), opens it in the workbench, uploads the database to its Test Data
   and confirms `POST /tests/{id}/validate?context=run` reports zero errors.
3. It picks the shared environment, presses Run and waits for the run to pass
   and the bookend `sqlite-functional-done`. For the second Test it first sets
   the console to DEBUG, then waits for the run to fail and the line
   `halted with status: failed`.
4. It reads the console, the session variables, the session's artifacts and the
   Test Data listing, then clears the session and deletes the imported Tests.

### Validation

- **Busy timeout:** with no `timeout` Driver option, `PRAGMA busy_timeout`
  returns one row: `30000` for Connect timeout 30 and `12000` for 12.
- **The script's own transaction:** `BEGIN`, an insert, `ROLLBACK`, then
  `SELECT count(*)` log `Statement 1: 0 rows changed`,
  `Statement 2: 1 rows changed`, `Statement 3: 0 rows changed` and
  `Statement 4: 1 rows`; the count is 5, as seeded; Rows changed 1.
- **Max rows 2 on five rows, then a DELETE:** `Statement 1: 2 rows`, WARN
  `Stopped after 2 rows (Max rows)`, Row count 2, rows 1 and 2 kept, and
  `Statement 2: 1 rows changed`.
- **Timeout 3 on an endless recursive query:** Reason `Timeout`, Error
  `Statement timed out after 3 seconds`; the Record line lands 3 to 8 seconds
  after the Log before the block; the next block reads the same file and
  counts 4 rows.
- **A File in a folder that does not exist:** Reason `Unreachable`, Error
  `Could not open the SQLite file {file}: unable to open database file`; the
  Record WARN is the block's only line (no Connected line).
- **Placeholders with no value, each beside a bound `:bound`:** Reason
  `Validation`; `@at_name` and `$dollar_name` give
  `Placeholder {name} has no value: write :{name} and add {name} to Parameters`;
  `?1` and `:1` give
  `Numbered placeholder 1 has no value: write :name and add name to Parameters`;
  `?` gives `A ? placeholder has no value: write :name and add name to Parameters`.
  Each block logs the Connected line, the ERROR `Statement 1 (...) failed: ...`
  line and the Record WARN line.
- **`CREATE VIRTUAL TABLE`:** `Statement 1: 0 rows changed`; Rows changed 0.
- **Driver option `isolation_level`:** Reason `Validation`, Error
  `SQLite Driver option 'isolation_level' is not supported: SQLite takes timeout and cached_statements`;
  no Connected line; the session's artifacts hold `sqlite-<token>.db` alone, so
  neither the refused block's file nor anything in the absent folder was made.
- **Read-only Test Data database:** the SELECT returns the three rows; the
  INSERT gives Reason `DatabaseError` and
  `attempt to write a readonly database`; a read-back counts 3 rows; Test Data
  lists `sqlite-readonly.db` alone and its bytes are the uploaded ones.
- **A Test Data name that is not there, Record and continue (second Test):**
  Reason `Unreachable`, Error
  `Could not open the SQLite file testdata://sqlite-missing-<token>.db: unable to open database file`
  (the File as typed), Success false, Rows empty, Row count 0, Rows changed 0;
  the block ends amber and its only line above DEBUG is the WARN
  `Run SQL failed (Unreachable): {Error}` with Source `SQL : Missing recorded`;
  the Log after it writes its line (Source `Log : After recorded`).
- **The same under Fail the block (second Test):** the engine writes ERROR
  `Block 'Missing fail' failed: Could not open the SQLite file testdata://sqlite-missing-fail-<token>.db: unable to open database file`
  with Source `SYSTEM`; the block writes no line of its own above DEBUG and
  ends failed; the run fails there and the Log after it never runs.
- **No server path (second Test):** with the console at DEBUG, no line and no
  bound output holds a `Connected to` line, a `Searched paths` text, a
  `/testdata/` folder or the missing file's name in any form but
  `testdata://...`; Test Data still lists `sqlite-readonly.db` alone.
- **Block states:** eleven blocks succeed and nine end amber in the first
  Test, whose run passes.
