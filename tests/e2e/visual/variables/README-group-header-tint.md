# V-VMGR-GROUP-TINT-01: Variable Manager group header tint

Verify that the PARAMETERS and VARIABLES group headers inside a Function rest at a 40 percent subtle tint.

## Prerequisites

`v-vmgr-group-tint-01.spec.ts` creates a Test from the v-vmgr-09 fixture through `POST /tests` in `beforeAll` and deletes it in `afterAll`.

## Steps

1. Open the Test in the Workbench.
2. Drill into its local Function and expand the Variable Manager.
3. Move the pointer off the panel.

## Validation

- **Background:** each header's background is `--color-bg-subtle` at 40 percent
- **Border:** each header has a 1 px bottom border in `--color-border-default` at 40 percent
