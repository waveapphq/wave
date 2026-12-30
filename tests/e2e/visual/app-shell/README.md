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

# V-FIELD-FOCUS: The one focus look

Verify that every kind of field shows the same thin gray ring while it has the focus, and that the search inside a dropdown is a field of its own (REQ-5.2.1.7, REQ-5.2.1.33).

## Prerequisites

```bash
./tests/e2e/fixtures/profiles/v-prof-03/01-seed.sh
```

The spec adds one Test with a Log Block, a Local Function and four variables, and a Suite of it, through the API.

## Steps

1. Open Edit Details of the Suite and reach Name, Description and Tags by click and with Tab, in both themes
2. Click the search boxes of the Tests page, the Run window, the palette and the Variable Manager
3. Open the Tags filter, the Tags field, and the Type and Environment lists of a new Profile
4. Reach the Status filter, a Profile's selects and a variable's Type with Tab
5. Go through the fields of the Log Block, of each variable's window and editor, of the Profile window and of the Publish window
6. Type `80` as the MCP port and a wrong variable name

## Validation

- **Focused field:** one 1px ring in the ring color, no outline, the border as it is at rest
- **Dropdown search:** focused at opening, a border on four sides, 8px of room around it, the icon inside, the list under it
- **Field with an error:** the red border stays and the ring is gray

# V-ICON-BUTTON-SIZES-01: Icon buttons at their own size

Verify that each icon button is a square of the size it asks for, with no side padding (REQ-5.2.1.6).

## Prerequisites

```bash
./tests/e2e/fixtures/profiles/v-prof-03/01-seed.sh
```

The spec adds two Tests (one holds the Blocks whose windows have icon buttons, a Note and a Test Data file), a Suite, a Regression, a library Function and an HTTP Profile through the API, and deletes them. The If/Else and Variable Setter windows use the seed of `visual/control-blocks/control-fields-seed.ts`.

## Steps

1. Open the left menu, close it, then open http://localhost:3000/dashboard in a 600px wide window
2. Open the Tests, Suites, Regressions and Functions lists, then the Suite and the Regression page in view and edit mode
3. Open Environments, SSH Hosts and the Variables window in Settings, then the Profile and the Copy Values windows
4. Open the Test in the Workbench: action bar, breadcrumb, console, Display Options, palette, a Note being edited, Quick Insert, a variable window, Test Data with a failed upload, Session Artifacts and the Functions Library
5. Open the windows of the JSON Parser, CSV Parser, If/Else, Variable Setter, HTTP Request and Python Blocks with their pickers and editors
6. Pause a Debug run at the first Block in a 1280px wide window

## Validation

- **24px:** the console header, the Text Size steps, a Note's color, Accept and Cancel, Add in the Profile binding window, Dismiss of a failed upload
- **28px:** each Close, Refresh and Maximize of a window, the pencils and exclude buttons of the Suite and Regression pages, the Workbench Back arrow, the shortcuts button, the palette's collapse button, the menu button of the narrow top bar
- **32px:** the left menu's theme and panel buttons, Back on the detail pages, the row buttons of lists and Settings, the action bar and the paused toolbar, the row buttons inside Block windows, Remove in the Profile binding window
- **Unchanged:** a file's Download at 36px, a part's Remove at 32px, Edit Tests 32px high with 12px sides, New Suite 40px high with 16px sides
