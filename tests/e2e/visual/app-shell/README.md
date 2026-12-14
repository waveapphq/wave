# V-BUTTON-BUSY-01: Busy buttons

Verify that a button keeps its word and its width while its work runs, with a spinner inside it (REQ-5.2.1.20).

## Prerequisites

The spec seeds one Test and one Suite through the API. It holds each request in the browser, then lets Validate through and refuses the others, so nothing is saved, deleted or run.

## Steps

1. Open http://localhost:3000/settings/network/proxy/setup, turn on "Use a proxy", pick Custom, type an IP or Hostname and a Port and press Save
2. Open the Suite, press the pencil of Details, change the name and press Save
3. On the Suite, press Delete, then Delete in the window
4. On http://localhost:3000/tests, export the Test and press Download
5. Import the exported file: press Validate, then Import
6. On the Suite, press Run, pick Local and press Run

## Validation

- **While the request is held:** the button is disabled and has `aria-busy`; its word stays in view and does not change; one spinner stands inside it; its width does not change
- **With an icon** (Save): the spinner has the icon's place and size, and the word does not move
- **With no icon** (Delete, Download, Validate, Import, Run): the spinner stands 4px before the word, 12px on a 40px high button and 10px on a 32px high one, and both are centered together
- **Once the request has ended:** the button looks as before

# V-SEARCH-BOX-01: Search boxes

Verify that every search box has the search icon at the left and, once there is text, a clear button at the right (REQ-5.2.1.7).

## Prerequisites

```bash
./tests/e2e/fixtures/profiles/v-prof-03/01-seed.sh
```

The spec adds two tagged Tests, a Suite, a Regression and two library Functions through the API.

## Steps

1. Open the Run dialog of the Suite and use both search boxes
2. Open the Run dialog of the Regression and use its suites and tests box
3. Open the Tags filter on http://localhost:3000/tests
4. Open the Functions Library in the Workbench
5. Edit the "Database Config" Profile, pick Staging and open Copy Values

In each box type a text, click the clear button, type again, press Tab and then Enter.

## Validation

- **Empty box:** the search icon alone
- **Box with text:** the search icon and one button named "Clear search" at the right end
- **Click or Enter on the clear button:** the box is empty, the cursor is in it, the whole list shows and nothing is picked
