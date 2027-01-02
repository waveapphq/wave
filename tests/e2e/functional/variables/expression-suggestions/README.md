# V-EXPR-SUGGEST: the expression suggestion list

Three specs prove when the expression suggestion list opens, what it lists in a
table variable's column places, and that it follows a suite or regression save
made in the same tab (REQ-3.1.3.13).

| Spec | What it proves |
|---|---|
| `v-expr-suggest-open-functional.spec.ts` | In a Block window expression field, no list opens after a space, a closing quote, a digit or an operator, or inside a string; a name being typed or a dot opens it; Ctrl+Space opens it anywhere. Inside a Template's `{{ }}`, no list opens after a space or a closing quote, a name being typed opens it, and Ctrl+Space opens it after a closing quote; plain text outside `{{ }}` opens none. In the Edit variable window, typing ` + "a" ` opens no list and Save is clicked straight away, without Escape |
| `v-expr-suggest-columns-functional.spec.ts` | `t[0]["`, `t[0]['`, `t.col("` and `t.cell(0, "` list the table's columns, and only them, under the one `Fields` header: a table that declares its columns shows each column's declared type, a table of row objects lists its first row's keys, and a table with no value lists nothing |
| `v-expr-suggest-suite-refresh-functional.spec.ts` | A suite variable renamed and saved on the Suites page, reached through the sidebar, shows under its new name after `suite.` back in the Workbench, and its old name is gone; a regression variable renamed and one removed on the Regressions page leave the list after `regression.`, and the new name shows; for a Test in two suites, or whose suite sits in two regressions, a save of one keeps the other's variable names in the list |

## Prerequisites

- Backend and frontend running, and the shared execution environment
- No service; `fixture.json` holds one Log whose message is an expression, and
  the variables `name`, `count`, `customers` (a table that declares its
  columns), `orders` (a table of row objects), `pending` (a table with no
  value), `greeting` (an Expression) and `banner` (a Template)
- The refresh spec makes its own suite with `api_host` and `max_retries`, adds
  the seeded Test to it, and deletes both afterwards; for the regression case
  it makes a suite holding the Test and a regression holding that suite with
  `reg_env`, `reg_region` and `reg_timeout`, and deletes all three afterwards
- The two-suite case makes two suites holding the Test, with `a_host` and
  `b_user`; the two-regression case makes one suite holding the Test and two
  regressions holding that suite, with `ra_env` and `rb_zone`; each deletes
  what it made afterwards

## Steps

1. Save `fixture.json` through `POST /tests` and check `POST /tests/{id}/validate`
   answers zero errors
2. Open the Test in the Workbench and the Log's Block window, or the Edit window
   of `banner` or `greeting`
3. Empty the field and type each case key by key, then press Ctrl+Space where
   the case says so

## Validation

- A no-list case shows no list for the time a list takes to open; a list case
  shows one list
- A column place lists exactly the table's columns under `Fields`; a picked
  column lands inside the quotes as `customers[0]["email"]`
- The Edit window's Save closes the window at the first click, and the saved
  Test holds `name + "!" + "a"`
- After the suite save, `suite.` offers `zone` and `max_retries`, never `api_host`
- After the regression save, `regression.` offers `reg_stage` and `reg_timeout`,
  never `reg_env` or `reg_region`
- After one of two suites is saved, `suite.` offers `a_zone` and `b_user`, never
  `a_host`; after one of two regressions is saved, `regression.` offers
  `ra_stage` and `rb_zone`, never `ra_env`
