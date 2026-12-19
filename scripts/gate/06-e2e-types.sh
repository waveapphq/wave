#!/bin/bash
# Gate 06: the TypeScript type check, the spec selection check and the lint of tests/e2e, in the wave-ci image.
#
# Usage: ./scripts/gate/06-e2e-types.sh
# WAVE_IN_CI_CONTAINER=1 runs the tools directly, as inside the wave-ci container.

NUMBER="06"
CHECK="E2E types"
SCRIPT="scripts/gate/06-e2e-types.sh"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOG="$ROOT/ci-output/06-e2e-types.log"

[ "$#" -eq 0 ] || { echo "Usage: $0" >&2; exit 2; }

if [ "${WAVE_IN_CI_CONTAINER:-}" != "1" ]; then
  # shellcheck source=../images/image-names.sh
  source "$ROOT/scripts/images/image-names.sh"
  if ! IMAGE="$(wave_ci_image_ready)"; then
    echo "$NUMBER $CHECK: failed (the CI image of this tree could not be built)"
    exit 2
  fi
  # keep-id: container files belong to the host user; cat ends with the log tee.
  podman run --rm --userns=keep-id -v "$ROOT:/workspace" -w /workspace \
    -e WAVE_IN_CI_CONTAINER=1 "$IMAGE" bash -c '"$0" 2>&1 | cat; exit "${PIPESTATUS[0]}"' "/workspace/$SCRIPT" 2>&1 \
    | sed -u "s#^Log: /workspace/#Log: $ROOT/#"
  exit "${PIPESTATUS[0]}"
fi

mkdir -p "$ROOT/ci-output"
exec > >(tee "$LOG") 2>&1
echo "Log: $LOG"

cd "$ROOT/tests/e2e" || exit 2
FAILED=()
tool() { # tool <name> <command>...
  local name="$1"
  shift
  echo "Running $name..."
  "$@" || FAILED+=("$name")
  echo ""
}
tool "E2E type check" npm run type-check
tool "E2E spec selection" npm run check:specs
tool "E2E lint" npm run lint

if [ "${#FAILED[@]}" -gt 0 ]; then
  reason=$(printf ', %s' "${FAILED[@]}")
  echo "$NUMBER $CHECK: failed (${reason:2})"
  echo "Log: $LOG"
  exit 1
fi
echo "$NUMBER $CHECK: passed"
echo "Log: $LOG"
