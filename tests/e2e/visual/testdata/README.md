# V-TESTDATA-02: Test Data sheet with nothing in it

Verify the sheet's empty state on a saved test with no files and its save-first
state on a canvas that was never saved (`testdata/td-sheet-empty-*`; TDATA-3,
TDATA-4, TDATA-6).

## Prerequisites

Runs on a clean database. TE-a/TE-b creates a one-Log test through the API and
deletes it in `afterEach`, so the database is clean on either side. TE-c needs no
backend entity at all: it opens a blank workbench after clearing the session and
localStorage.

## Steps

1. Open http://localhost:3000/workbench?editTest={id} and click the Test Data chip
2. Upload one file through the API and press Refresh
3. Open http://localhost:3000/workbench (never saved) and click the Test Data chip

## Validation

- **Empty state (TE-a):** "No test data yet" over "Upload the files this test
  reads. Reference them as testdata:// paths where a block reads a file." with an
  "Upload files" button that opens the same hidden file input; it renders inside
  the drop zone; Upload and New folder are live; no filter row, no meta line, no
  footer note.
- **Listing-driven (TE-b):** one uploaded file plus Refresh replaces the empty
  state with the file row, the singular "1 file - 9 B" meta line and the footer.
- **Save first (TE-c):** "Save the test first to add files."; Upload and New
  folder are disabled AND visibly disabled (opacity 0.5, not-allowed cursor); no
  filter row, no drop zone, no tree, no empty state, no footer note.
