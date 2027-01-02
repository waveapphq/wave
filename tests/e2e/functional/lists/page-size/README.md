# V-LAYOUT-PAGE-SIZE: entries per page are kept in the tab

Each table keeps the entries per page picked last, and an address that holds `pageSize` wins (REQ-5.2.1.50).

## Prerequisites

No service. 26 Tests and two Suites of them seeded through the API, and one trusted SSH host with its own name, removed at the end.

## Steps

Pick 50 on the Tests list, in SSH Hosts and on a Suite; leave by the menu and come back, reload, open `/tests?pageSize=10` and a new tab.

## Validation

- Each table shows the picked size and as many rows; another table keeps its own
- A Suite's size holds for every Suite
- The address wins over the kept size, and a new tab starts at the default
