# V-HTTP-PARTS-VISUAL-ERROR Parts Editor Errors - Functional

The HTTP Block's parts editor refuses a part with an empty Name, and a file part with an empty Source, in both
views with the per-part message the server gives (REQ-5.2.7.3, HTTP-10). A wholly empty row is dropped and not
flagged, and the part number counts the kept rows from 0.

## Prerequisites

- Backend on the shard's port (Playwright fixtures).
- Frontend on the shard's frontend port.

## Execution Steps

1. POST `fixture.json` to `/tests` and assert `POST /tests/{id}/validate` returns zero errors; open it in the
   workbench.
2. Open the HTTP Block's config, the Body group, and the Parts editor; it holds the part `note`.
3. Visual view: Add Part twice, fill only the second new row's Value; then its Name; then switch it to File with
   no Source; empty the first part's Name and fill it again; fill the Source.
4. Code view: write a text part with `"name": ""`, then a file part with `"source": ""`, then good parts.
5. Visual view: Add Part, Save, save the Block and the Test, and read the stored Block.

## Validation Criteria

- A row with a field filled and no Name shows `Part #1: text parts need "name" and "value"`, its Name field is
  `aria-invalid`, and the editor's Save is disabled; the wholly empty row between is not flagged.
- A file row with no Source shows `Part #1: file parts need "name" and "source"`; with the first part's Name
  empty too, the strip shows that part's message.
- The Code view gives the same messages for `"name": ""` and `"source": ""` and disables Save.
- The stored Block holds the good parts only, the wholly empty row dropped.
