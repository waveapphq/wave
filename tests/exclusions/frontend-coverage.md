# Frontend Coverage Exclusions Registry

This document maintains an authoritative registry of all approved coverage exclusions in the frontend codebase. Each exclusion has a unique identifier that is referenced in the source code.

This registry is one of the exclusion lists in [README.md](README.md), which holds the rules for all of them.

**POLICY**: Modifications to this document require explicit authorization. Adding new exclusions or modifying existing ones without approval is strictly forbidden.

## Correlation Rules

- **Each ID appears at least once in code** - Every `COV-*` ID in this registry MUST be found in the codebase
- **IDs may be reused for same pattern** - An ID can appear multiple times when the same exclusion rationale applies (e.g., same guard pattern repeated across files, multiple callbacks with identical untestability reasons)
- **Validate by searching for the ID** - To find where an exclusion is used, search the codebase for the exact ID (e.g., `grep -r "COV-SSR-001"`)
- **IDs are immutable** - Once assigned, an ID never changes even if code moves to a different file
- **Orphaned IDs are violations** - If an ID exists in this registry but not in code (or vice versa), it's a policy violation

## Exclusion Categories

| Category | Code | Description |
|----------|------|-------------|
| SSR | `COV-SSR-*` | Server-side rendering environment checks (jsdom always has `window`) |
| JSDOM | `COV-JSDOM-*` | Browser APIs not available in jsdom test environment |
| BRANCH | `COV-BRANCH-*` | V8 branch coverage tracking anomalies (code executes but v8 tracks branches separately) |
| DEFENSIVE | `COV-DEF-*` | Defensive null/undefined checks for rare edge cases |
| REACT | `COV-REACT-*` | React 19 concurrent mode behaviors not reproducible in jsdom |
| RADIX | `COV-RADIX-*` | Radix UI Portal-based components inaccessible in jsdom |
| UNREACH | `COV-UNREACH-*` | Architecturally unreachable code paths (defensive/completeness code) |
| ROUTER | `COV-ROUTER-*` | Router wrapper state management callbacks tested at component level |
| CONTAINER | `COV-CONTAINER-*` | Container-level callbacks requiring complex integration test setup |
| V8 | `COV-V8-*` | V8 coverage instrumentation quirks (import tracking, etc.) |
| HOOK | `COV-HOOK-*` | Hook callbacks that are exposed but primarily used internally |
| ENV | `COV-ENV-*` | Environment detection code (browser vs test environment) |
| AST | `COV-AST-*` | AST traversal edge cases for rare/defensive node types |
| CTRL | `COV-CTRL-*` | Control flow branches for early-exit after validation errors |
| ERR | `COV-ERR-*` | Error handling paths that cannot be triggered in tests |
| TYPE | `COV-TYPE-*` | Type inference branches for operator/expression type checking edge cases |

