# V-SUITE-DETAIL-TAGS: tags on a Suite's Test table

A Suite's Test rows carry the Tests' tags: the Tags column (off by default, offered in Columns) shows them, and the tag filter offers them and matches any picked tag (REQ-5.2.1.36).

## Prerequisites

No service. The spec seeds through the backend API three one-Log Tests tagged `alpha`, `beta` and `gamma`, `gamma` (with a per-run suffix) and a Suite of the three, named `zz-suite-detail-tags ...`.

## Steps

1. Open the Suite, open Columns and turn on Tags.
2. Open the Suite, open the tag filter, pick `alpha` and `beta`.

## Validation

- The Tags column is off by default and each row shows its Test's tags once turned on
- The filter offers the three tags, and the Tests with `alpha` or `beta` show while the one with only `gamma` does not
