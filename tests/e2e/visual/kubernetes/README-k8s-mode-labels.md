# V-PLUGIN-K8S-MODE-LABELS: K8s mode row labels

The mode row of K8s Get and K8s Top reads "Select by", and K8s Delete's reads "Delete by", in a read-only window and in an editable one, after a save and a reload (K8SREAD-1).

## Prerequisites

- Backend and frontend of the E2E run; no cluster.
- The spec seeds its own library Function through POST /functions and its own Test through POST /tests, and deletes both at the end.

## Steps

1. Open the library View of the seeded Function and open the K8s Get, K8s Top and K8s Delete windows in turn.
2. Open the seeded Test in the workbench, pick Selector under K8s Get's and K8s Top's mode rows and save those two windows, close the K8s Delete window unchanged, then save the Test.
3. Reload the page and open the three windows again.

## Validation

- Read-only windows: the READ-ONLY pill shows; Get and Top read "Select by", Delete reads "Delete by"; each combobox is named by its label; "Search by" shows nowhere.
- Editable windows: the same labels; K8s Get's before and after its pick, K8s Top's before its pick, K8s Delete's with no pick.
- The saved Test stores `search_by: selector` and `select_by: selector`, and `delete_by: name`.
- After the reload: the same labels, with Selector, Selector and Name shown.
