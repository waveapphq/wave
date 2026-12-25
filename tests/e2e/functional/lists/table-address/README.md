# V-TABLE-ADDRESS: tables keep their state in the address

Every table outside a dialog keeps its search, filters, page and page size in the address, each finished change one step of Back and Forward (REQ-5.2.1.50, REQ-5.2.1.5).

## Prerequisites

No service. The spec seeds through the backend API 13 Tests, Suites, Regressions, Functions, Profiles and Environments named `zz-table-addr-... item NN` or `... left out`, 12 trusted SSH hosts, 12 additional certificates, one finished run with a report per Test, and a run of a Suite and of a Regression of all of them with one Test left out. It removes all of them at the end.

## Steps

1. On each table: search, pick another page size, go to page 2, search again; then Back and Forward through every change, reload, and open the address in a second browser.
2. On each table with a filter: pick a choice, Back, Forward, reload, second browser.
3. On a Suite run and a Regression run: take every status out of the filter.
4. Type a search letter by letter; use both Certificates tables; click a Name header on each table.
5. On the Tests and the Suites list: type a search and click a name before the search settles, while the code of the next page is held.

## Validation

- The address holds `search`, `page`, `pageSize` and the filter, prefixed `builtin-` and `additional-` on Certificates; `regressionId` and `session` stay
- Back and Forward show each earlier and later look, the old page size included
- A reload and a second browser show the same rows
- A run names no status while Excluded is hidden and `status=all` once the filter is cleared
- A typed word is one step, and a sort is in no address
- A name clicked before the search settles opens that Test or Suite, and its address stays
