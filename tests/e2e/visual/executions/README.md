# V-EXEC-RUNNING-TEST-01: The Execution page of a running Test

Verify the page a running Test run opens (REQ-5.2.1.40).

## Prerequisites

No seed script. The spec clears the data, makes one Test that holds its run open, starts it on Local through the API, and stops and deletes both.

## Steps

1. Open http://localhost:3000/executions/<run id> while the run goes

## Validation

- **Page:** it stays on this address, with the Test's name as its title
- **Buttons:** Stop with its menu, View Running and Export in one row; no Report, Re-run or Delete
- **Table:** one row with the status Running, the time so far and Download only; no pager
- **Info and Console:** the status Running, the Environment Local, and the Console below the table

# V-EXEC-REGRESSION-HEADER-01: Expand All and Collapse All

Verify the two icon buttons in the table header of a Regression run's page (REQ-5.2.1.40).

## Prerequisites

No seed script. The spec clears the data, makes a Regression of three Suites, runs it once through the API and deletes it all.

## Steps

1. Open http://localhost:3000/executions/<run id> and point at both icons
2. Click "Expand All"

## Validation

- **Place:** the middle between the two icons stands over the chevrons of the Suites, and Name over the Suite names, each within 1px, with the Suites closed and open
- **Header:** no sort arrow; the Suites stand in run order
- **States:** with all Suites closed "Collapse All" is off, with all open "Expand All" is off; each shows its name on hover, off too
- **Tests:** an open Suite shows its Tests, their names a little right of the Suite names
