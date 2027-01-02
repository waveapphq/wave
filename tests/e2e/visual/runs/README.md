# V-ENV-WINDOW-01: The Environment window

Verify the one Environment window of the Workbench and the Run dialogs: its list, its sizes and how it opens (REQ-5.2.1.28).

## Prerequisites

```bash
./tests/e2e/scripts/reset.sh
```

The spec seeds twelve Environments beside the built-in Local, one Test, one Suite and one Regression through the API.

## Steps

1. Open the Test in the Workbench, press "Select Environment", pick Production and open the window again
2. Open the Run dialog of the Test with one, eight and thirteen Environments, and in a 600px high browser window
3. Run the Suite on Integration, Development, Local, QA Lab and Staging, then open its Run dialog
4. Pick rows, search and clear the search
5. In the Workbench, pick Staging, then Production, opening the window again after each
6. Open the window of the toolbar button, Debug, a Suite's Run and a Regression's Run and watch the first frames

## Validation

- **Toolbar button:** no chevron
- **Toolbar window:** "Select Environment" with the Test's name, search box "Search…", no Cancel and no Run; a click on a row picks it and closes the window
- **Order:** each Environment once; the chosen one on top and in view, then Recent by newest run, then Others from A to Z, with a divider between the groups; no labels before the first run
- **Click:** only the fill with the checkmark moves, no row does
- **Search:** one list from A to Z with no labels, or "No environments found"; clearing it brings the list back with the filled row in view
- **Manage Environments:** below the list, in view wherever the list is scrolled
- **Sizes:** 400px wide, 360 to 624px high with a footer and 566px without; Suites and Regressions 960 by 680px; never higher than 90% of the browser window; a search changes nothing
- **First frame:** the window stands at its final place and size, over a darkened page

# V-RUN-WINDOW-REASONS-01: Why Run is off

Verify the strip at the bottom left of the Run window that says why Run cannot start (REQ-5.2.1.28).

## Prerequisites

```bash
./tests/e2e/scripts/reset.sh
```

The spec seeds three Environments beside the built-in Local, a Suite of three Tests and one Test that holds a run open through the API.

## Steps

1. Open the Run window of the Suite, clear and pick the Tests and pick an Environment
2. Open it while a run of another Test goes, then stop that run
3. Open the Run window of one Test, with no other run and with one
4. In the window of one Test, press Run with a start that is refused with a long text, and point at the strip
5. Open the Run window of the Suite in a 600px wide browser window

## Validation

- **Amber:** "Select an Environment and at least one Test.", "Select an Environment." or "Select at least one Test."; none once all is picked
- **Red:** "Another run is in progress." in place of any amber text; it goes when that run ends
- **Run:** off while a strip gives one of these reasons, on after another refusal
- **Place:** one line high, from the left edge of the footer to 16px before Cancel; under the buttons below 640px
- **Text:** whole in both windows; one that does not fit ends in an ellipsis and shows whole on hover

# V-DELETED-PICKS-01: No Longer Available

Verify the look of the window that names what was deleted, after Run and in a past run (REQ-5.2.1.28, REQ-5.2.1.40).

## Prerequisites

```bash
./tests/e2e/scripts/reset.sh
```

Each test seeds its own Environment, Tests, Suites and Regression through the API and deletes them.

## Steps

1. Open the Run window of a Regression with 24 Tests, delete 14 of them over the API and press Run
2. Do the same with a Suite and its Environment, then with a Suite, its Environment and three Tests
3. Delete the Regression, then a Test, while its own Run window is open, and press Run
4. Open the past run of a deleted Test and press "Open in Workbench"

## Validation

- **Window:** 448px wide and centered, the amber triangle in its circle, the title "No Longer Available", one line that says what was deleted
- **List:** only for more than one Test, bullets, under each Suite's icon and name for a Regression; at most 256px high, scrolls to its last Test; a long name ends in an ellipsis and shows whole on hover
- **Picks deleted:** "Cancel" and "Select New" at the right, the focus on "Select New"
- **The started one deleted:** one button in the middle, "Back to Regressions" or "Back to Tests"
- **Past run:** one button in the middle, "OK"
