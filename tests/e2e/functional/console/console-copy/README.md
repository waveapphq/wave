# Console Copy, Right-Click Menu and Download

| Spec | Covers |
|------|--------|
| `v-console-copy-menu.spec.ts` | V-CONSOLE-COPY-MENU: Ctrl+C and the right-click menu with no selection, one inside a row, one over several rows and one that left the screen, on the live Workbench, Workbench history and the Execution page; none in a report |
| `v-console-download.spec.ts` | V-CONSOLE-DOWNLOAD: Copy logs with its count, a partial copy, Download logs with nothing filtered and with each filter, the file name, and the error count of lines the tab does not hold |

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- Shared E2E Environment (`ensureEnvironment` creates it if absent); clipboard permissions granted by the specs
- No fixture file: each spec saves its own Tests and Suite through the API and deletes them

## Steps

1. Run the Test live and tracked, and its Suite tracked; open the console on each surface
2. Select text with the mouse, press Ctrl+C, Shift+F10 and the right button, and use every menu item
3. Press Copy logs and Download logs with Show at WARN, Errors only on, System Logs off and nothing filtered

## Validation

- **Copy:** the clipboard holds exactly the selection; Copy Row and Rows give the rows whole
- **Files:** `<name>-<date>-<time>.log` in the console's time zone, with the lines as Copy Row gives them
- **Counts:** Download All has every line written, Download Visible the lines the filter lets through; both counts match the files
- **Copy feedback:** the exact tooltip, a check for two seconds, no toast; the tooltip with Download All stays under the pointer
