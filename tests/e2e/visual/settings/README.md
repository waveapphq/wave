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

# V-SET-01-EMPTY: Environments on a fresh WAVE

Verify that a fresh WAVE lists only the built-in Local Environment in Settings, Environments and shows no empty state (REQ-4.7.10).

## Prerequisites

A clean database: the spec runs in the empty-DB project, after the global reset. No seed.

## Steps

1. Open http://localhost:3000/settings/environments
2. Type a search that matches nothing
3. Click About in the section nav

## Validation

- **Local only:** one row, Local, Description "-", Usage "0 profiles"; "Showing 1-1 of 1 environments"
- **No empty state:** no "No environments yet" text and no "Create your first environment" button
- **No match:** the search shows "No environments match your filters"
- **Section nav:** seven sections plus the Network toggle; About opens

# V-ENV-LOCAL-01: the built-in Local Environment and Manage Environments

Verify the Local row, its dimmed Delete and the Mass Action box with their tooltip, the Edit Environment form for Local, and the Manage Environments row in the Workbench picker, the Environment selection dialog and the Tests, Suites and Regressions Run dialogs (REQ-4.7.10, REQ-5.2.1.42).

## Prerequisites

The spec resets the data, then seeds through the backend API: Environments Staging and Production, one Test, a Suite holding that Test and a Regression holding that Suite. Local is never edited.

## Steps

1. Open http://localhost:3000/settings/environments; open Local's row menu and hover Delete
2. Click Mass Action and hover Local's select box
3. Click the pencil on Local's row, then Cancel
4. Open the seeded Test in the Workbench and open the Environment control beside Run; type a search that matches nothing
5. Open the Test again and click Run with no Environment picked; type a search that matches nothing
6. Open Tests, click Run on the seeded Test's row; type a search that matches nothing
7. Open Suites and Regressions, click Run on the seeded row

## Validation

- **Local row:** Description "-", Usage "0 profiles", pencil and row menu
- **Row menu:** Export and Duplicate enabled; Delete dimmed and disabled; hover shows "Local is built in and cannot be deleted" beside Delete, not over it
- **Mass Action:** Local's select box is disabled with the same tooltip; Production's is enabled
- **Edit Environment:** Name "Local" read-only; Description and Tags editable; Save Changes enabled
- **Pickers:** each lists Local; "Manage Environments" with a gear icon at its start is the last row, under the Environment list; in the Workbench picker above Remember selection, in the selection dialog above Cancel; it stays when the search matches nothing
- **Suites and Regressions Run dialogs:** each lists Local and Staging; "Manage Environments" reads on one line with the gear icon first

# V-SETTINGS-DISABLED-FIELDS: disabled Settings fields

Verify that a disabled field looks disabled: muted background, half strength, not-allowed cursor and no border change under the pointer; inside a row that is already faded it fades once (REQ-5.2.1.6). Nothing is saved.

## Prerequisites

No seed. The spec lays a custom proxy with no password over the read of `GET /network/proxy` and an enabled schedule over `GET /api/backup/schedule`, answers the proxy check with no problems, and holds each Save in the browser, then aborts it. MCP authentication is off, as the stack starts.

## Steps

1. Open http://localhost:3000/settings/network/proxy/setup, change Port and click Save while the save is held
2. Flip the theme from the sidebar
3. Open http://localhost:3000/settings/backup, change Save Directory and click Save while the save is held
4. Open http://localhost:3000/settings/mcp with authentication off and point at Username and Password

## Validation

- **Proxy Setup during Save:** IP or Hostname, Port, Username, Password and the address entry are disabled, each at opacity 0.5 on the muted background with the not-allowed cursor, with the same border under the pointer, in both themes; the stored setting is unchanged
- **Periodic Backup during Save:** the cron field, Max Backups to Keep and Save Directory look the same way, in both themes; the stored schedule is unchanged
- **MCP Server, authentication off:** the Username and Password rows are at opacity 0.5; their disabled fields stay at full strength on the card background, so each is faded once, and keep the default cursor and the strong border under the pointer, in both themes

# V-CERTIFICATES-HEADERS: Certificates subsection titles

Verify that Built-in Authorities, WAVE Host's Store and Additional Certificates draw their title in the shared section header, with the same look as before (REQ-5.2.1.42). Nothing is saved.

## Prerequisites

No seed. The spec lays a certificate store over the `host_store` of `GET /network/certificates`, so the host store card can be picked on any WAVE host.

## Steps

1. Open http://localhost:3000/settings/backup and note the "Periodic Backup" title line
2. Open http://localhost:3000/settings/network/certificates
3. Pick "This WAVE host's store", then click Cancel

## Validation

- **Look:** each title has the Periodic Backup title's font size, weight, line height, letter spacing and color, starts at its section's left edge, and its content starts 16px under it
- **Shared header:** each title sits in a line that computes like the Periodic Backup title line (flex, space-between, centered, 24px gap), with the same title margins
