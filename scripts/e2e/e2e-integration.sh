#!/bin/bash
# The whole integration Playwright group across the shard containers; it starts the service stack.
#
# Usage: ./scripts/e2e/e2e-integration.sh
#
# Exit code, log and artifacts are those of scripts/gate/15-playwright.sh.

if [ "$#" -ne 0 ]; then
  echo "Usage: $0" >&2
  exit 2
fi

exec "$(dirname "${BASH_SOURCE[0]}")/../gate/15-playwright.sh" integration
