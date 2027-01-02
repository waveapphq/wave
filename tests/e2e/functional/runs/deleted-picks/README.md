# V-DELETED-PICKS-FUNCTIONAL: Run with picks that are gone

Run pressed with an Environment, Tests or Suites that no longer exist opens one window that names all of them (REQ-5.2.1.28, LISTRUN-18, LISTRUN-19, LISTRUN-20).

## Prerequisites

No service. Each test seeds through the backend API four Tests, two Suites that share one Test, a Regression of them and an Environment, named `zz-deleted-picks ...`.

## Steps

1. Open the Run window of a Suite, a Regression, a Test and a Re-run, pick, then delete or take out picks through the API and press Run.
2. Answer with Select New and with Cancel.
3. Delete the Test, Suite or Regression itself and start its run from the list, its page and Re-run.
4. Do the same with files of an open Test at stake.
5. `v-deleted-picks-workbench-functional.spec.ts`: choose an Environment in the Workbench, delete it, and press Run, Debug, Run Current and Run of a Function.

## Validation

- Title `No Longer Available`, the exact line, and a list only when more than one is gone, under each Suite's name in a Regression; a Test of two Suites counts once
- `Select New` keeps every other pick and drops the deleted ones; `Cancel` closes both windows
- `Back to Tests`, `Back to Suites` or `Back to Regressions` alone when the started thing is gone; the list it opens is read again
- No run starts, no file goes, and the question about files comes only once nothing is gone
- Workbench: after either answer the deleted Environment is no longer chosen; Select New opens the Environment window without it
