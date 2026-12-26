# V-ACCESSIBLE-NAMES: names and states for a screen reader

Controls that had no name, or no state, now say what they are (REQ-5.2.1.6).

## Prerequisites

The shared E2E Environment, no service. The spec seeds a Test with two Blocks that have no label (admin bulk add, since the canvas always gives one), two Regressions of two Suites, a Suite of two Tests and a Test with one variable, all named `zz-names ...`.

## Steps

1. Open the Test with the unlabeled Blocks and read the name of each.
2. Open Run Regression, open and close each Suite and clear its checkbox.
3. Run the Test with the variable and press the eye of its row.
4. Open the page of the Suite and of a Regression and read the name of each row's pencil.

## Validation

- An unlabeled Block reads `HTTP block` or `Log block`, a labeled one its own label
- The arrow reads `Show Tests of <Suite>` with its expanded state, and the checkbox the Suite's name
- The eye reads `Show runtime value of <name>` with its pressed state
- Each pencil is a link named `Edit <name of the row's Test or Suite>`
