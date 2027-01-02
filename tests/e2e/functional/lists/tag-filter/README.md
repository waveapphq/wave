# V-TAG-FILTER-ANY: tag filters match any picked tag

Two picked tags show the rows with either tag on the Functions list, the Functions library and a Regression's Suite table (REQ-5.2.1.36).

## Prerequisites

No service. The spec publishes three library Functions and seeds three Suites in one Regression through the backend API, tagged `alpha`, `beta` and `gamma`, `gamma` (with a per-run suffix); teardown deletes the Functions with `?cascade=true`.

## Steps

1. Functions list narrowed to the seeded Functions: pick `alpha` and `beta` in the tag filter.
2. Workbench palette, Library: search the seeded Functions, pick `alpha` and `beta`.
3. The Regression's page: pick `alpha` and `beta` in the Suite table's tag filter.

## Validation

- Each filter offers all three tags
- The entries with `alpha` or with `beta` show; the one with only `gamma` is filtered out
