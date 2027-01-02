# V-WORKBENCH-DEFAULTS: Settings > General and the Defaults of the Workbench

The four pages of Settings > General, the defaults of the runtime and console options, and the window that
applies saved defaults to the open Test or Function.

## Prerequisites

- The stack's frontend. Each test starts its own backend (`helpers/spawn-backend.ts`) and points the page at it
  (`helpers/page-backend.ts`), so no setting of the shared stack changes.

## Steps

1. Open `/settings`, `/settings/general` and each General page from the menu
2. Leave the Workbench page with a staged change and answer the question each way
3. Save defaults and a Run Log Level with nothing open; open a Test, a run in history and a Suite's run
4. Use Manage Defaults and Restore Defaults in both menus
5. Save with a Test open that has its own options, and answer Cancel, Save Only, then Save and Apply; the same on
   Logging, with a Function, with a Test never saved and with an empty canvas

## Validation

- **Pages:** the menu entries, titles, rows and help lines, word for word; bare Settings shows Logging
- **Defaults:** `GET /settings/workbench-defaults` and `GET /settings/log-level` hold what was saved, and the Test, history
  and the Execution page start with it
- **Apply window:** its title, text and three buttons; Cancel saves nothing, Save Only leaves the changed options of
  the Test, Save and Apply puts all of them on the defaults, Log Level included
