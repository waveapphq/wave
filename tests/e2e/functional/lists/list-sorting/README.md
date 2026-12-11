# V-LIST-SORTING-FUNCTIONAL: Tests Tags Sort and Regressions Server Sort

Tests sort by Tags; the Regressions list opens by Name and every header sorts on the server (REQ-5.2.1.35, REQ-5.2.1.37).

## Prerequisites

- Backend and frontend on the shard's ports; no external service
- Six Tests (four for the Tags sort, one of them without tags), two Suites and three Regressions with different suites, tags and creation order seeded through the API

## Steps

1. Open the Tests list on the seed token, show the Tags column from the Columns menu and click Tags twice
2. Open the Regressions list on the seed token, show Tags, Created At and Updated At from the Columns menu, then click each header twice

## Validation

- Tags order: no tags first, then by the sorted, joined, lowercased tags
- The Regressions read sends `sort=name:asc` on open and `sort=<field>:<dir>` per header; the rows follow it
