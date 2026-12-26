# V-ERROR-CARD: the card of an error at the root of the app

An error that reaches the top of the app shows a card with one message, folded Details, Try Again and Reload Page (REQ-5.2.1.22).

## Prerequisites

No service and no seed. The spec makes the browser refuse the leave listener the app adds outside its router, as long as a flag in the tab is set.

## Steps

1. Load the page with the flag set; press Try Again three times, clear the flag and press it again.
2. Open Details, read the text and copy it; press Reload Page.
3. Fail the tags read of the Suites list with a long reason and open Details.

## Validation

- The card reads `This section encountered an error.` each time, with no advice and no Go to Dashboard
- Details holds the error's own text; a long line wraps clear of the copy button, on the blocked page card too
- Try Again draws the app again, and Reload Page loads the page
