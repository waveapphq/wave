# V-PATH-PLAIN-FORMAT-FUNCTIONAL: plain path rows take plain text only

A row that takes a file or folder path takes plain text only, so its Edit value
sheet shows no Format control (REQ-3.4.2.2): Python and Shell Script Script File,
Working Directory on Python, Shell Script and Shell Exec, SQL File and the SQLite
File, K8s Copy Source Path (To Pod) and Target Path (From Pod), Helm Chart and
Helm Path.

## Prerequisites

- A running stack and the shared execution environment (`ensureEnvironment`).
- `fixture.json`: one Python, Shell Script, Shell Exec, SQL (SQLite, SQL from a
  file), two K8s Copy (To Pod and From Pod) and one Helm Install Block, each with
  its path rows filled. The test seeds it itself with `POST /tests`, checks that
  `POST /tests/{id}/validate` reports zero errors, and deletes it at the end.

## Steps

1. Import the fixture and open it in the workbench.
2. For each Block: open its config sheet, open every group card, and for each
   path row open the Edit value sheet with the row's expand, write a new path
   that starts with `~/`, Save the sheet, Close it; then Save the config sheet.
3. Save the Test, read `GET /tests/{id}/workflow`.
4. Reload the Test on the canvas and open each row's sheet again.

## Validation

- Each sheet's footer shows Literal, Close and Save, and no Format control: no
  Format select and no Format button.
- The stored workflow holds each path exactly as typed.
- After the reload each row shows its path, its sheet holds the same text, and
  the sheet still shows no Format control.
