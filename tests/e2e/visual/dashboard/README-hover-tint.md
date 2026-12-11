# V-DASH-HOVER-01: Hover tints on cards and menu items

Verify that a Recent Executions card and a row action menu item draw the subtle hover background, and the card also a shadow.

## Prerequisites

`v-dash-hover-01.spec.ts` runs the v-dash-04 seed in `beforeAll`: executions for the Dashboard cards and tests for the Tests list.

## Steps

1. Open the Dashboard and hover the second Recent Executions card, then move the pointer away.
2. Open the Tests list, open the row action menu of the first test, point at Edit, then at Duplicate.

## Validation

- **Card at rest:** no subtle background, no shadow
- **Card hovered:** background is `--color-bg-subtle` and the card has a shadow; the tint leaves with the pointer
- **Menu item hovered:** Duplicate's background is `--color-bg-subtle`; at rest it has none
