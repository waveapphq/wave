# V-TOAST-PILE: the toast pile

Errors and warnings stay until closed; several toasts lie in one pile that the pointer or the keyboard opens into a stack (REQ-5.2.1.19).

## Prerequisites

No service. The spec seeds one Test of six Logs that pass and six that fail. A warning comes from Run Current with no Environment chosen, an error from Run Current on a failing Log, a success from one that passes. `helpers/toasts.ts` reads and moves the toasts.

## Steps

1. Raise a warning and an error, change page and wait past the 5 second timer; close both; raise a success and wait.
2. Raise a warning, two errors and two successes; open the pile with the pointer, wait, close one success, then point away.
3. Raise a warning and six errors, then six successes.
4. Raise the same warning twice, then the same error twice with another error between.
5. Reach the toasts with Tab and close them with Enter and Space.
6. Answer every backend call 502 and read the place of the pile and the open stack.
7. Raise a warning, then an error, with the server reachable; read the place of the single toast, the pile and the open stack.

## Validation

- No error or warning leaves by itself; a success does, but not while the stack is open
- At rest no X shows; in the open stack every toast has one, successes stand above, errors and warnings below, and no error moves when a success leaves
- At most 5 per group: the warning goes before the oldest error, and a success never pushes out an error
- A repeated warning or error is one toast, the newest of its group
- The pile and the stack stand 12 px above the offline pill, and Retry takes the click
- With the server reachable, one toast, the pile and the stack stand 16 px from the bottom and the right edge of the window
