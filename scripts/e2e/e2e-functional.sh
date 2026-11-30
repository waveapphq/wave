#!/bin/bash
# The whole functional Playwright group across the shard containers; it starts no service stack.
#
# Usage: ./scripts/e2e/e2e-functional.sh
#
# Exit code, log and artifacts are those of scripts/gate/15-playwright.sh.

if [ "$#" -ne 0 ]; then
  echo "Usage: $0" >&2
  exit 2
fi

exec "$(dirname "${BASH_SOURCE[0]}")/../gate/15-playwright.sh" functional
