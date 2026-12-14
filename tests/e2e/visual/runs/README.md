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
- **Sizes:** 400px wide, 360 to 624px high with a footer and 566px without; Suites and Regressions 800 by 616px; never higher than 90% of the browser window; a search changes nothing
- **First frame:** the window stands at its final place and size, over a darkened page
