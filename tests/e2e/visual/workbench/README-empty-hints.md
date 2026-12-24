# V-EMPTY-HINTS-01: The hint of an empty canvas

Verify that an empty Test and an empty Function show the same hint in the dashed box under Start (REQ-5.2.1.21).

## Prerequisites

No seed script. The spec makes a Test with one empty Local Function through the API and deletes it.

## Steps

1. Open http://localhost:3000/workbench?newTest=true
2. Open the seeded Test and enter its Function

## Validation

- **Text:** "Drag a Block from the palette or press Ctrl+Space." in both
- **Place:** centered in the dashed box, not cut
- **A Test with a Block:** no hint
