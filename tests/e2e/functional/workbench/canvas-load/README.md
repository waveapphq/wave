# V-SHARD-BUILD-COPY: a shard serves its own copy of the frontend build

`v-shard-build-copy-functional.spec.ts` proves that a Playwright shard's frontend serves a copy of the build taken at shard start, so emptying and rebuilding the shared `frontend/build` folder mid-run never breaks the Workbench canvas.

## Prerequisites

- A shard of the sharded run, or a targeted run, with the clone mounted writable
- Renames the shared build folder for a moment and always puts it back; the copy check runs first, so the folder is never touched while the shard serves it directly

## Steps

1. Add a probe file to the shared build folder and ask the shard's frontend for it
2. Move the shared build folder aside, leave an empty one, open the Workbench canvas
3. Put the build back and reload

## Validation

- The shard does not serve the probe added after it started
- The canvas loads while the shared folder is empty, and again after it is back
