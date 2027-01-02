# Settings, Environments (V-ENV-PAGE, V-ENV-LOCAL-BUILTIN)

The Environments page lists the Environments without redirects, and every WAVE has a built-in Environment named Local that cannot be deleted or renamed (REQ-4.7.10).

## Prerequisites

No service. V-ENV-PAGE seeds three Environments with `fixtures/settings/v-env-page-01/01-seed.sh`. V-ENV-LOCAL-BUILTIN resets the Environments through the admin reset, so it runs in the destructive project; it adds its own Environments and puts the shared E2E Environment back after each test. It never edits Local.

## Steps

1. V-ENV-LOCAL-BUILTIN: reset the Environments and read them through the API and Settings, Environments, then reload.
2. Open Local's row menu and hover Delete; press Mass Action and hover Local's select box.
3. Open Edit on Local, then Cancel; send a rename and a delete of Local through the API.

## Validation

- After the reset Local is the one Environment, id `00000000-0000-0000-0000-000000000001`, no description and no tags; its row reads `-` and `0 profiles`, with no empty state
- Local's Delete is dimmed with the tooltip `Local is built in and cannot be deleted`; its select box is disabled with the same tooltip while another Environment's is enabled
- Local's name is read-only while Description and Tags stay editable
- The rename answers 409 `Local is built in and cannot be renamed`, the delete 409 `Local is built in and cannot be deleted`, and Local stays
