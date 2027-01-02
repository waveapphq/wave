# V-CONSOLE-MENUS: The console's menus and the windows of a run

Verify the looks of the console's header and menus, of Runtime Options and of the windows that ask before a run's results or files go (REQ-3.4.2.7, REQ-3.7.2.6, REQ-3.2.1.2, REQ-5.2.1.23).

## Prerequisites

No seed script. The spec creates two Tests and one library Function through the API: one Test writes three files and has two SFTP Blocks with no open session, which log a warning; the other holds its run open.

## Steps

1. Run the first Test and read the console at 1280, 1440 and 1920px
2. Open Show, the right-click menu with and without a selection, the Download logs menu with Show at WARN, and the gear
3. Open Runtime Options before a run, while a run is paused and while it goes, in a 1440px wide window drawn in Liberation Sans, the font of the approved picture
4. Press Reset, then Run and Debug with Reset State on Run on, on the Test and on the Function
5. Press Run and Debug again with the option off
6. Close the Function with changes, with changes and a finished run, and with a finished run alone; close the Test
7. Open Manage Defaults, switch Pause on Errors on and press Save, then Escape

## Validation

- **Source column:** 20 characters wide; "Shell Script", "Shell Exec", "SFTP" and "Log" stand whole, "SFTP : Fetch the logs" ends with an ellipsis
- **Menus:** items, order, icons, checks, counts and dividers as listed in the spec; Restore Defaults shows only while an option differs from its default
- **Runtime Options:** between Debug and Run, right before Stop during a run; blue while an option is on; the toolbar stays on one row and the paused buttons keep their labels
- **Reset and file windows:** 400px wide, icon over a blue title, the choices or file rows, Cancel and a red button; Cancel starts nothing
- **Close windows:** an amber sign, the sentence with the quoted name, the two file rows after a run that left files, the buttons in order
- **Apply window:** Cancel, Save Only and a blue Save and Apply; Escape saves nothing
