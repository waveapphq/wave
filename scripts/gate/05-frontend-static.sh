#!/bin/bash
# Gate 05: ESLint over src/ and tests/ and the TypeScript type check of the frontend, in the wave-ci image.
# Both tools run, and the result names each one that failed. Nothing is fixed.
#
# Usage: ./scripts/gate/05-frontend-static.sh
# WAVE_IN_CI_CONTAINER=1 runs the tools directly, as inside the wave-ci container.

NUMBER="05"
CHECK="Frontend static"
SCRIPT="scripts/gate/05-frontend-static.sh"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOG="$ROOT/ci-output/05-frontend-static.log"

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

cd "$ROOT/frontend" || exit 2
FAILED=()
tool() { # tool <name> <command>...
  local name="$1"
  shift
  echo "Running $name..."
  "$@" || FAILED+=("$name")
  echo ""
}
tool ESLint npm run lint
tool "TypeScript type check" npm run type-check

if [ "${#FAILED[@]}" -gt 0 ]; then
  reason=$(printf ', %s' "${FAILED[@]}")
  echo "$NUMBER $CHECK: failed (${reason:2})"
  echo "Log: $LOG"
  exit 1
fi
echo "$NUMBER $CHECK: passed"
echo "Log: $LOG"
