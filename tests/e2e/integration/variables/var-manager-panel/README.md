# Variable Manager Panel - Integration

End-to-end coverage of the Variable Manager panel. The specs that need no service are in
`functional/variables/var-manager-panel/`.

| Spec | Fixture | Covers |
|------|---------|--------|
| `v-var-rename-delete-functional.spec.ts` | none (a blank `zz-` Test per test, built through the UI) | a rename through the variable's Edit window (row pencil, Name, Save) follows an HTTP output binding and an XML Parser query alias (the alias key in the queries, their output types and the binding) and a run writes the new names; a rename follows the `{{ }}` of a Template variable and the name in an Expression variable and a run prints the same values; the delete dialog counts the blocks that read a variable (Cancel keeps it) and names the block whose output binding it clears |

The spec uses `functional/variables/var-manager-panel/references-helpers.ts` and
`functional/variables/var-manager-panel/unused-places.ts`.

## Pre-requisites

- Backend on the shard's port (Playwright fixtures).
- Frontend on the shard's frontend port.
- The shared environment `E2E Execution Env` (provisioned by `ensureEnvironment`).
- The `http-echo` service (plain-HTTP health listener): `./scripts/e2e/e2e-stack.sh up --wait http-echo`.
