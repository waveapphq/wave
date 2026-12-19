#!/bin/bash
# Targeted Playwright run - one isolated container, exactly the given specs.
#
# Usage:
#   ./scripts/e2e/e2e-targeted-local.sh integration/secrets/secret-leak-canary/v-secret-leak-canary-functional.spec.ts [more specs...]
#
# Spec paths are relative to tests/e2e/. Reuses the wave-e2e image of this tree and
# run-e2e-shard.sh (own backend, frontend preview, ephemeral DB), so a targeted
# run is bit-for-bit the same environment as a full scripts/gate/15-playwright.sh
# shard. Each path runs in the config of its group (functional/, integration/ or
# visual/); a group with no specs is skipped. The frontend bundle is rebuilt only when missing or stale
# (force with WAVE_E2E_REBUILD=1).
# Services come from tests/e2e/services/spec-services.json; an unlisted folder starts every service.
#
# This is the fail-first iteration tool; the merge gate is still the full
# scripts/gate/15-playwright.sh run.

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
FRONTEND_DIR="$PROJECT_ROOT/frontend"
E2E_DIR="$PROJECT_ROOT/tests/e2e"
OUTPUT_DIR="$PROJECT_ROOT/ci-output"
LOG_FILE="$OUTPUT_DIR/ci-playwright-targeted.log"
ARTIFACTS_DIR="$OUTPUT_DIR/e2e-targeted-artifacts"

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <spec-path-relative-to-tests/e2e> [more specs...]"
  exit 2
fi

FUNCTIONAL_SPECS=""
INTEGRATION_SPECS=""
VISUAL_SPECS=""
for given in "$@"; do
  spec="${given#./}"
  if [ ! -f "$E2E_DIR/$spec" ]; then
    echo "❌ Spec not found: tests/e2e/$spec"
    exit 2
  fi
  case "$spec" in
    functional/*) FUNCTIONAL_SPECS="$FUNCTIONAL_SPECS $spec" ;;
    integration/*) INTEGRATION_SPECS="$INTEGRATION_SPECS $spec" ;;
    visual/*) VISUAL_SPECS="$VISUAL_SPECS $spec" ;;
    *)
      echo "❌ Not in a Playwright group: tests/e2e/$spec"
      exit 2
      ;;
  esac
done

# shellcheck source=../images/image-names.sh
source "$PROJECT_ROOT/scripts/images/image-names.sh"
if ! IMAGE_NAME="$(wave_e2e_image_ready)"; then
  echo "❌ The E2E CI image of this tree could not be built"
  exit 1
fi

rm -rf "$ARTIFACTS_DIR"
mkdir -p "$ARTIFACTS_DIR"
echo "Log: $LOG_FILE"

cd "$FRONTEND_DIR"
if [ ! -d node_modules ]; then
  echo "📦 Installing frontend npm dependencies..."
  npm ci
fi
cd "$E2E_DIR"
if [ ! -d node_modules ]; then
  echo "📦 Installing E2E npm dependencies..."
  npm ci
fi

# Rebuild the bundle only when missing, older than frontend/src, or not
# stamped as an e2e build (a bundle from another flow lacks the baked
# VITE_API_BASE_URL and silently reroutes the app through the preview proxy).
cd "$FRONTEND_DIR"
E2E_BUILD_STAMP="build/.wave-e2e-build"
if [ "${WAVE_E2E_REBUILD:-0}" = "1" ] || [ ! -d build ] || \
   [ ! -f "$E2E_BUILD_STAMP" ] || \
   [ -n "$(find src -newer build -print -quit 2>/dev/null)" ]; then
  echo "✅ Building frontend bundle..."
  VITE_API_BASE_URL=http://localhost:8000 \
    npx vite build --outDir build --emptyOutDir > "$ARTIFACTS_DIR/vite-build.log" 2>&1 || {
      echo "Vite build failed:"
      tail -30 "$ARTIFACTS_DIR/vite-build.log"
      exit 1
    }
  touch "$E2E_BUILD_STAMP"
else
  echo "✅ Reusing existing frontend bundle (frontend/build)"
fi

NAME="wave-e2e-targeted"
podman rm -f "$NAME" > /dev/null 2>&1 || true

# WAVE_E2E_KEEP_STACK=1 leaves the services running between runs.
SERVICES=0
if [ -n "$INTEGRATION_SPECS" ]; then
  read -r -a integration_specs <<< "$INTEGRATION_SPECS"
  NEEDED="$(node "$SCRIPT_DIR/e2e-spec-services.mjs" --map "$E2E_DIR/services/spec-services.json" "${integration_specs[@]}")"
  service_names=()
  case "$NEEDED" in
    none) ;;
    all)
      SERVICES=1
      echo "✅ Ensuring real-service stack is up..."
      ;;
    *)
      SERVICES="$NEEDED"
      read -r -a service_names <<< "$NEEDED"
      echo "✅ Ensuring real-service stack is up: $NEEDED"
      ;;
  esac
fi
if [ "$SERVICES" != "0" ]; then
  "$SCRIPT_DIR/e2e-stack.sh" up --wait "${service_names[@]}"
  if [ "${WAVE_E2E_KEEP_STACK:-0}" != "1" ]; then
    trap '"$SCRIPT_DIR/e2e-stack.sh" down' EXIT
  fi
fi

echo "✅ Running targeted specs in one isolated container:"
printf '   %s\n' "$@"

set +e
# --network slirp4netns:allow_host_loopback=true lets the shard reach the
# host-published stack ports at the slirp gateway (10.0.2.2).
podman run \
  --rm \
  --name "$NAME" \
  --userns=keep-id \
  --network slirp4netns:allow_host_loopback=true \
  --sysctl net.ipv4.ping_group_range="1000 1000" \
  --memory 2g \
  --memory-swap 2g \
  -v "$PROJECT_ROOT:/workspace" \
  -v "$ARTIFACTS_DIR:/artifacts" \
  -e "SHARD_INDEX=1" \
  -e "SHARD_TOTAL=1" \
  -e "ARTIFACTS_DIR=/artifacts" \
  -e "WAVE_E2E_SERVICES=$SERVICES" \
  -e "TARGET_SPECS=${FUNCTIONAL_SPECS# }" \
  -e "TARGET_INTEGRATION_SPECS=${INTEGRATION_SPECS# }" \
  -e "TARGET_VISUAL_SPECS=${VISUAL_SPECS# }" \
  "$IMAGE_NAME" \
  /workspace/scripts/e2e/run-e2e-shard.sh 2>&1 | tee "$LOG_FILE"
EXIT_CODE="${PIPESTATUS[0]}"
set -e

echo ""
echo "Artifacts: $ARTIFACTS_DIR (backend.log, <group>-results/, traces)"
echo "Log: $LOG_FILE"
exit "$EXIT_CODE"
