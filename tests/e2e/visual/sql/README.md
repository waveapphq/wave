# V-PLUGIN-SQL-01: SQL Editor Footer

Verify the Get Tables chip in the SQL editor footer (SQL-12): where it sits, its failed state when the SSH Blocks of a tunnel have not run, and its busy labels. The config sheet checks of the same spec are described in its fixture folder README.

## Prerequisites

No seed script. Each footer test creates its own Test through `POST /tests` and deletes it afterwards: SSH Session Open (`bastion.example.com`), SSH Tunnel Open on Local Port 25433, then a SQL Block on PostgreSQL with Host `127.0.0.1` and Port 25433. No SSH Block runs, so no SSH session is live. The busy test holds the Get Tables job on `connecting`, then `reading`, so nothing is reached.

## Steps

1. Open the Test at http://localhost:3000/workbench?editTest=<id>, open the SQL Block's settings and the SQL row's editor
2. failed: click Get Tables, then hover the failed chip
3. busy: click Get Tables, then Stop

## Validation

- **Footer:** the chip sits between F1 Help and Close, on the same line
- **Failed:** the chip reads `Could not get tables. Try again` in the error color with the alert icon, and that text is the button's name; its tooltip reads `Run SSH Session Open and SSH Tunnel Open first, then try again`; one toast titled `Could not get tables` carries the same reason
- **Busy:** the chip reads `Connecting…`, then `Getting tables…`, each with the spinner and a square Stop (`Stop getting tables`); Stop brings back `Get Tables`
