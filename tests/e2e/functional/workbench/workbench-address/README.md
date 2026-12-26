# V-WORKBENCH-ADDRESS: the Workbench address names the Test and the Function

The address keeps the open Test (`editTest`) and the Functions a person is inside (`function`), and each move is one step of Back (REQ-5.2.1.5, REQ-3.1.1.4).

## Prerequisites

No service. The spec seeds through the backend API Tests with a Function inside a Function and a Suite of two Delay Tests named `zz-wb-address ...`, and library Functions named `zz-wba ...`. It uses the helpers of `../../runs/debug-step/` and `../../runs/run-mirror/`.

## Steps

1. Open a Test from the Tests list, enter both Functions, go Back and Forward, use the breadcrumb and the Go back arrow, reload, open the address in a second browser.
2. Open an address whose Function is gone; jump with Focus Current; do the same moves in the library View.
3. With unsaved edits go Back, or by address, to another Test; reload inside a Function.
4. Open the plain address by the menu, after a first save, during a run and with nothing open.
5. Watch from a second browser, then browse there; follow a Suite run; follow a link after a finished run.

## Validation

- The address names the Test and the path of Block ids; Back goes out one Function at a time
- A reload and a second browser open the same Test at the same depth; what is gone opens the deepest level left, with no message
- Replacing unsaved work asks, and Cancel puts the address back; a reload brings the edits back with no question
- WAVE's own changes of the address add no step; a watching tab stays plain
- During a run the address names the Test on screen; a link opens what it names while a finished run holds the session
