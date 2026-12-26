# V-PAGE-LINKS: controls that only open a page are links

A control that only opens a page opens it in a new tab on Ctrl or middle click and in this tab on a plain click (REQ-5.2.1.5).

## Prerequisites

No service. The spec seeds through the backend API Tests, Suites, Regressions and a Function named `zzl ...`, one finished run of a Suite with its report and one of a Test, and a Suite that a Delay holds running.

## Steps

1. Open the page of each control: Settings menu, Back arrows, breadcrumbs, names and icons of the lists, Suite and Regression pages, Dashboard, report, run, past run and Function pages.
2. Ctrl click and middle click it, then click it.
3. During a run: View Running, View Execution, Back to Reports and View execution in the toast of a refused delete.
4. Change a Settings switch, then click a menu entry and Ctrl click it.

## Validation

- Each control is a link with its address; both new tab clicks open that page and leave this tab as it is
- A plain click opens the page here, and asks first when Settings hold unsaved changes
- A Test name, Edit of a Test and the Go back arrow inside a Function stay buttons
