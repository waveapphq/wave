# Backend Coverage Exclusions

This list holds every line that the backend's coverage leaves out on purpose. The backend tests measure backend/wavecore/ and fail below 100% coverage. A line leaves coverage only with a pragma: no cover comment that names its BCOV ID, and that ID must have an entry here. Coverage.py leaves out two kinds of typing-only lines by its own defaults, and they need no entry: if TYPE_CHECKING imports and the ... bodies of protocols and overloads.

This list is one of the exclusion lists in [README.md](README.md), which holds the rules for all of them.

## Correlation Rules

- **Each ID appears at least once in code** - Every `BCOV-*` ID in this list is found in `backend/wavecore/`
- **IDs may be reused for the same cause** - An ID appears at each place where the same reason holds
- **Find a place by searching for the ID** - For example `git grep -n "BCOV-XXX-NNN"`
- **IDs never change** - An ID stays the same when its code moves to another file
- **Orphaned IDs are violations** - An ID in this list but not in the code, or in the code but not in this list, is a policy violation
