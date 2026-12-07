# V-NETWORK-ADD-DIALOGS-SCROLL: long input in the Network add dialogs

Verify that Add Certificate and Add Hosts keep their title and their Cancel and Add footer in view when the input is long, and that the body scrolls inside a dialog no taller than 85% of the window (NET-4, NET-8). Nothing is saved.

## Prerequisites

No seed. The spec reads twelve built-in authorities whose PEM the parse endpoint reads cleanly from `GET /network/certificates/builtin` and `GET /network/certificates/{id}`.

## Steps

1. Open http://localhost:3000/settings/network/certificates, click "Add certificate" and paste the twelve PEM blocks
2. Scroll the dialog body to the last preview row, then click Cancel
3. Open http://localhost:3000/settings/network/ssh-hosts, click "Add hosts", pick "Paste lines" and paste twenty lines that are not known_hosts lines
4. Scroll the dialog body to the last failure line, then click Cancel

## Validation

- **Add Certificate:** twelve preview rows; the "Add Certificate" title, Cancel and Add stay fully in the window before and after scrolling to the last row; the dialog is at most 85% of the window tall
- **Add Hosts:** twenty "Line N: ..." failure lines; the "Add Hosts" title, Cancel and Add stay fully in the window before and after scrolling to the last line; the dialog is at most 85% of the window tall

# V-SETTINGS-SECTION-STATES: Settings section titles and failed list loads

Verify that six Settings sections draw their title in the shared section header and that Variables and Environments show a failed list read under their kept header (SETTINGS-7, SETTINGS-17, SETTINGS-18, LIST-5).

## Prerequisites

No seed. Failed reads are forced in the browser: `GET /server/status`, `GET /environments` and `GET /variables/system` answer 500 with a reason until the spec lets them through.

## Steps

1. Open http://localhost:3000/settings/backup and note the "Periodic Backup" title line
2. Open Environments, Variables, WAVE Server, Backup and About and compare each title
3. Open WAVE Server with its status read failing and note the section error
4. Open Environments, then Variables, with the list read failing; click Try Again once the read is let through

## Validation

- **Titles:** Environments, System Variables, WAVE Server, Create Backup, Restore from Backup and About WAVE compute like the Periodic Backup title and its line; each subtitle is 14px text 4px under the title line; Import and New Environment (Environments) and Import (Variables) sit on the title's centerline, right of it
- **Failed Environments and Variables reads:** title, subtitle and actions stay; under them the section error (`environments-error`, `system-variables-error`) has role alert, exactly the read's reason and one Try Again, and computes like the WAVE Server section error; Try Again loads the section and the error goes
