# V-SAVE-VARIABLES-FUNCTIONAL: Every Save Keeps the Variables

Save and Close, both switch Saves and toolbar Save store the variables; Discard and Stay restores them (REQ-5.2.1.22).

## Prerequisites

- Backend and frontend on the shard's ports; no external service
- Each test seeds its own Test with one saved String variable

## Steps

1. Open the Test and add a String variable through the Variable Manager
2. Save and Close; Save & Open New from a Workbench link and from the Tests list; Discard and Stay; toolbar Save then reload

## Validation

- `GET /tests/{id}` holds the added variable after each save
- Discard and Stay drops the added variable, Save turns off, and a reload shows only the saved one
