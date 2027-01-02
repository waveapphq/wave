# V-SHEET-02: Functions Library window

`v-sheet-02.spec.ts`. The Functions Library window moves, resizes and stacks as
every floating window does, and a moved window reopens where and as large as it
was left (REQ-5.2.1.38, REQ-5.2.1.50).

## Prerequisites

- Backend and frontend running (the worker's stack ports)
- No seeded data: each test publishes its own library Functions; S3 resets the
  data first, because the window's height follows every Function of the library

## Steps

1. Open the library from the Tools Palette, drag it by its header, close it and
   open it again
2. Open a Shared Function Block's window and click its From-library link
3. With two Functions, drag the library by its header, close it, hold the read
   of the Functions and open it again; release the read; close it, publish four
   more Functions and open it again

## Validation

- **Window:** the resize handle, the search, Refresh and the header are there;
  the window reopens at the place it was dragged to
- **Side by side:** the library opens over the Block's window, which stays open,
  and its search holds the Function's name
- **Loading:** the place, width and height are those the window was left at, and
  the placeholder cards are cut at its edge with no scroll bar
- **Loaded:** the box stays with the same two Functions; with six it grows to fit
  them, around the same center and at the same width
