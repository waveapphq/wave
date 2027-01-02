# V-LAYOUT-BLOCK-SECTIONS: each Block window is kept in the tab

A Block's settings window comes back with its sections, branch cards, place and size (REQ-5.2.1.50).

## Prerequisites

No service. One Test of two HTTP Clients and two Switches, seeded through the API and never run.

## Steps

1. Open two sections and Secrets of one HTTP Client; reopen it, open the other one, leave and come back, reload.
2. Close the first case card of one Switch; reopen it, open the other Switch, reload.
3. Move and resize a window, reload, open it again, then again in an 800 x 600 browser window.

## Validation

- Each Block keeps its own sections, cards, place and size; the other Block of its type has the defaults
- A reload opens no window by itself, and a kept window opens in view
