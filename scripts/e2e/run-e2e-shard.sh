#!/bin/bash
# One E2E shard in a wave-e2e container: own backend and frontend, then the functional, integration and visual specs.
#
# Callers: scripts/gate/15-playwright.sh and scripts/e2e/e2e-targeted-local.sh.
# Required env vars:
#   SHARD_INDEX          1-based shard number (1..SHARD_TOTAL)
#   SHARD_TOTAL          total number of shards
# Optional:
#   ARTIFACTS_DIR              test results folder inside the container (default /artifacts)
#   WAVE_E2E_GROUPS            comma-separated groups to run (default functional,integration,visual)
#   WAVE_E2E_SERVICES          services whose ports to wait for, space-separated; 0: none; unset, empty or 1: every one
#   WAVE_E2E_SPECS             comma-separated spec paths relative to tests/e2e
#   TARGET_SPECS               space-separated functional spec paths; targeted mode, no type check
#   TARGET_INTEGRATION_SPECS   space-separated integration spec paths; targeted mode, no type check
#   TARGET_VISUAL_SPECS        space-separated visual spec paths; targeted mode, no type check
#
# Exit code: non-zero if a group's run failed.

set -u

SHARD_INDEX="${SHARD_INDEX:?SHARD_INDEX required}"
SHARD_TOTAL="${SHARD_TOTAL:?SHARD_TOTAL required}"
ARTIFACTS_DIR="${ARTIFACTS_DIR:-/artifacts}"

# The groups in run order, each with its config and its specs of a targeted run.
GROUPS_IN_ORDER=(functional integration visual)
declare -A CONFIG_OF=(
  [functional]=playwright.functional.config.ts
  [integration]=playwright.integration.config.ts
  [visual]=playwright.config.ts
)
declare -A TARGETS_OF=(
  [functional]="${TARGET_SPECS:-}"
  [integration]="${TARGET_INTEGRATION_SPECS:-}"
  [visual]="${TARGET_VISUAL_SPECS:-}"
)
RUN_GROUPS="${WAVE_E2E_GROUPS:-functional,integration,visual}"
runs_group() { [[ ",$RUN_GROUPS," == *",$1,"* ]]; }
TARGETED="${TARGETS_OF[functional]}${TARGETS_OF[integration]}${TARGETS_OF[visual]}"

PREFIX="[shard-${SHARD_INDEX}/${SHARD_TOTAL}]"
log() { echo "${PREFIX} $(date +%T.%3N) $*"; }

# The same binaries npx resolves, without an npm parent process per call.
PLAYWRIGHT=(npx playwright)
if [ -x /workspace/tests/e2e/node_modules/.bin/playwright ]; then
  PLAYWRIGHT=(/workspace/tests/e2e/node_modules/.bin/playwright)
fi
VITE=(npx vite)
if [ -x /workspace/frontend/node_modules/.bin/vite ]; then
  VITE=(/workspace/frontend/node_modules/.bin/vite)
fi

log "starting shard"

# One type-check per run: shard 1 owns it, and targeted runs skip it.
if [ "$SHARD_INDEX" = "1" ] && [ -z "$TARGETED" ] && [ -z "${WAVE_E2E_SPECS:-}" ]; then
  log "type-checking tests/e2e"
  if ! ( set -o pipefail
         cd /workspace/tests/e2e && npm run --silent type-check 2>&1 | sed "s|^|${PREFIX} |" ); then
    log "type-check failed - fix the errors above (no tsc? run npm ci in tests/e2e)"
    exit 1
  fi
  log "type-check clean"
fi

# helpers/config.ts reads the store at the same path, through os.tmpdir().
DATA_DIR="$(dirname "$(mktemp -u)")/wave-shard-data"
CONFIG_FILE="${DATA_DIR}.config.yaml"
mkdir -p "$DATA_DIR" "$ARTIFACTS_DIR"

# Fixed ports: each shard container has its own network namespace.
BE_PORT=8000
FE_PORT=3000

# The shared compose stack on the host loopback, reached over the slirp gateway.
SSH_TARGET_HOST=10.0.2.2
SSH_MAIN_PORT=9445
SSH_NO_SFTP_PORT=9447
SSH_NO_FWD_PORT=9448

# HTTP-side services on the same gateway; config.ts already defaults HTTP_TARGET_HOST to it.
HTTP_ECHO_PORT=9449
TLS_LAB_PORT=9454
PROXY_PORT=9458
NETCAT_TCP_ECHO_PORT=9470

# ---------------------------------------------------------------------------
# Start backend
# ---------------------------------------------------------------------------
BE_PID=""
: > "$ARTIFACTS_DIR/backend.log"

# Starts a backend with a new config and an empty data folder.
start_backend() {
  log "starting backend (uvicorn) on 127.0.0.1:${BE_PORT}"
  # Test Data sits in read-only folders, so they are made writable before the delete.
  [ ! -d "$DATA_DIR" ] || chmod -R u+rwX "$DATA_DIR"
  if ! rm -rf "$DATA_DIR"; then
    log "could not empty ${DATA_DIR} - see the error above"
    exit 1
  fi
  mkdir -p "$DATA_DIR"
  if ! /workspace/scripts/e2e/e2e-config-with-key.sh "$CONFIG_FILE"; then
    log "could not write ${CONFIG_FILE} - see the error above"
    exit 1
  fi
  cd /workspace/backend || exit 1
  WAVE_CONFIG_FILE="$CONFIG_FILE" \
  WAVE_ADMIN_ALLOWED=true \
  WAVE_STORAGE_BASE_PATH="$DATA_DIR" \
  WAVE_SECURITY_CORS_ORIGINS="http://localhost:${FE_PORT},http://127.0.0.1:${FE_PORT}" \
  WAVE_LOG_LEVEL=WARN \
    poetry run uvicorn wavecore.api.app:app \
      --host 127.0.0.1 --port "$BE_PORT" \
      --log-level warning \
      --timeout-keep-alive 300 \
      >> "$ARTIFACTS_DIR/backend.log" 2>&1 &
  BE_PID=$!
}

# Stops the backend and what it started; force after 10 s.
stop_backend() {
  pkill -P "$BE_PID" 2>/dev/null || true
  kill "$BE_PID" 2>/dev/null || true
  local tries=0
  while [ "$tries" -lt 200 ] && kill -0 "$BE_PID" 2>/dev/null; do
    sleep 0.05
    tries=$(( tries + 1 ))
  done
  kill -9 "$BE_PID" 2>/dev/null || true
  wait "$BE_PID" 2>/dev/null || true
}

start_backend

# ---------------------------------------------------------------------------
# Start frontend (vite preview) of the bundle built on the host and mounted.
# The shard serves its own copy, so a mid-run rebuild of frontend/build cannot remove a served chunk.
# ---------------------------------------------------------------------------
BUILD_COPY="$(dirname "$(mktemp -u)")/wave-shard-build"
if ! rm -rf "$BUILD_COPY"; then
  log "could not empty ${BUILD_COPY} - see the error above"
  exit 1
fi
# With no build, vite preview's own error in frontend.log says so.
if [ -d /workspace/frontend/build ]; then
  log "copying frontend/build to ${BUILD_COPY}"
  if ! cp -a /workspace/frontend/build "$BUILD_COPY"; then
    log "could not copy frontend/build to ${BUILD_COPY} - see the error above"
    exit 1
  fi
fi
log "starting frontend (vite preview) on 127.0.0.1:${FE_PORT}"
cd /workspace/frontend
"${VITE[@]}" preview --outDir "$BUILD_COPY" --port "$FE_PORT" --strictPort --host 127.0.0.1 \
  > "$ARTIFACTS_DIR/frontend.log" 2>&1 &
FE_PID=$!

# ---------------------------------------------------------------------------
# Clean shutdown on exit, even on failure.
# ---------------------------------------------------------------------------
cleanup() {
  log "cleaning up services"
  for pid in "$FE_PID" "$BE_PID"; do
    if [ -n "${pid:-}" ] && kill -0 "$pid" 2>/dev/null; then
      pkill -P "$pid" 2>/dev/null || true
      kill "$pid" 2>/dev/null || true
    fi
  done
  # Up to 1 s for both to exit, then force.
  local tries=0
  while [ "$tries" -lt 20 ]; do
    kill -0 "$FE_PID" 2>/dev/null || kill -0 "$BE_PID" 2>/dev/null || break
    sleep 0.05
    tries=$(( tries + 1 ))
  done
  for pid in "$FE_PID" "$BE_PID"; do
    if [ -n "${pid:-}" ] && kill -0 "$pid" 2>/dev/null; then
      kill -9 "$pid" 2>/dev/null || true
    fi
  done
}
trap cleanup EXIT

# ---------------------------------------------------------------------------
# Health checks - poll until each service responds or hit a 60s timeout.
# ---------------------------------------------------------------------------
wait_for_url() {
  local name="$1"
  local url="$2"
  local deadline=$(( $(date +%s) + 60 ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if curl -sf -o /dev/null "$url"; then
      log "${name} ready"
      return 0
    fi
    sleep 0.2
  done
  log "${name} did not become ready in 60s"
  case "$name" in
    backend) tail -50 "$ARTIFACTS_DIR/backend.log" | sed "s|^|${PREFIX} |" ;;
    frontend) tail -50 "$ARTIFACTS_DIR/frontend.log" | sed "s|^|${PREFIX} |" ;;
  esac
  return 1
}

# Reachability over the slirp gateway of a compose port that has no HTTP health check.
wait_for_tcp() {
  local name="$1" host="$2" port="$3"
  local deadline=$(( $(date +%s) + 60 ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if (exec 3<>"/dev/tcp/${host}/${port}") 2>/dev/null; then
      log "${name} reachable (${host}:${port})"
      return 0
    fi
    sleep 0.2
  done
  log "${name} not reachable at ${host}:${port} in 60s (is the compose stack up?)"
  return 1
}

# Waits for a compose service's port when the run uses that service.
wait_for_service() {
  local service="$1"
  shift
  case "${WAVE_E2E_SERVICES:-1}" in
    0) return 0 ;;
    1) ;;
    *) [[ " $WAVE_E2E_SERVICES " == *" $service "* ]] || return 0 ;;
  esac
  wait_for_tcp "$@"
}

wait_for_url backend "http://127.0.0.1:${BE_PORT}/health" || exit 1
wait_for_url frontend "http://127.0.0.1:${FE_PORT}/" || exit 1
wait_for_service sshd ssh-stack "$SSH_TARGET_HOST" "$SSH_MAIN_PORT" || exit 1
wait_for_service sshd-no-sftp ssh-stack-no-sftp "$SSH_TARGET_HOST" "$SSH_NO_SFTP_PORT" || exit 1
wait_for_service sshd-no-fwd ssh-stack-no-fwd "$SSH_TARGET_HOST" "$SSH_NO_FWD_PORT" || exit 1
wait_for_service http-echo http-echo "$SSH_TARGET_HOST" "$HTTP_ECHO_PORT" || exit 1
wait_for_service tls-lab tls-lab "$SSH_TARGET_HOST" "$TLS_LAB_PORT" || exit 1
wait_for_service http-proxy http-proxy "$SSH_TARGET_HOST" "$PROXY_PORT" || exit 1
wait_for_service netcat-echo netcat-echo "$SSH_TARGET_HOST" "$NETCAT_TCP_ECHO_PORT" || exit 1

log "all services ready"

# ---------------------------------------------------------------------------
# Test config env for every Playwright run.
# ---------------------------------------------------------------------------
cd /workspace/tests/e2e
export WAVE_E2E_BACKEND_PORT="$BE_PORT"
export WAVE_E2E_FRONTEND_PORT="$FE_PORT"
export SSH_TARGET_HOST="$SSH_TARGET_HOST"
export CI=1
# Presets that keep the browser from rewriting its own environment at launch.
export DBUS_SESSION_BUS_ADDRESS=disabled:
export FC_FONTATIONS=1

# Plan mode: targeted (given files), planned (this shard's bin of the profile), fallback (no profile: --shard).
WEIGHTS_FILE="/workspace/tests/e2e/shard-weights.json"
PLAN_MODE="fallback"
rm -f "$ARTIFACTS_DIR"/plan-*.txt
if [ -n "$TARGETED" ]; then
  PLAN_MODE="targeted"
  for group in "${GROUPS_IN_ORDER[@]}"; do
    log "targeted mode: ${group}='${TARGETS_OF[$group]}'"
    # The lists are space separated, one spec per word.
    read -r -a targets <<< "${TARGETS_OF[$group]}"
    printf '%s\n' "${targets[@]}" > "$ARTIFACTS_DIR/plan-${group}.txt"
  done
elif [ -f "$WEIGHTS_FILE" ]; then
  PLAN_MODE="planned"
  log "planning shard ${SHARD_INDEX}/${SHARD_TOTAL} from shard-weights.json"
  PLAN_ARGS=(--shards "$SHARD_TOTAL" --shard-index "$SHARD_INDEX" --weights "$WEIGHTS_FILE"
             --e2e-dir /workspace/tests/e2e --out-dir "$ARTIFACTS_DIR" --groups "$RUN_GROUPS")
  if [ -n "${WAVE_E2E_SPECS:-}" ]; then
    PLAN_ARGS+=(--specs "$WAVE_E2E_SPECS")
  fi
  # Never fall back to --shard here: the other shards run planned bins, so a count-based slice would drop files.
  if ! ( set -o pipefail
         node /workspace/scripts/e2e/e2e-shard-plan.mjs "${PLAN_ARGS[@]}" 2>&1 | sed "s|^|${PREFIX} |" ); then
    log "planner failed - stopping this shard so no planned file is skipped (see the planner output above)"
    exit 1
  fi
  for plan in plan-functional.txt plan-integration.txt plan-visual.txt plan-empty-db.txt; do
    if [ ! -f "$ARTIFACTS_DIR/$plan" ]; then
      log "planner wrote no ${plan} - stopping this shard"
      exit 1
    fi
  done
elif [ -n "${WAVE_E2E_SPECS:-}" ]; then
  log "a spec list needs shard-weights.json - stopping this shard"
  exit 1
fi

# Run one group: the files of plan_file, or --shard=K/N with no plan.
run_phase() {
  local label="$1" plan_file="$2" json_out="$3" out_dir="$4"
  shift 4

  local mode_args=()
  if [ -f "$plan_file" ]; then
    local files=()
    mapfile -t files < <(grep -v '^[[:space:]]*$' "$plan_file" || true)
    if [ "${#files[@]}" -eq 0 ]; then
      log "${label}: empty plan for this shard - skipping"
      return 0
    fi
    log "running ${label} shard ${SHARD_INDEX}/${SHARD_TOTAL} (planned ${#files[@]} files)"
    mode_args=("$@" "${files[@]}")
  else
    log "running ${label} shard ${SHARD_INDEX}/${SHARD_TOTAL} (--shard fallback)"
    mode_args=("$@" --shard="${SHARD_INDEX}/${SHARD_TOTAL}")
  fi

  PLAYWRIGHT_JSON_OUTPUT_NAME="$json_out" \
    "${PLAYWRIGHT[@]}" test \
      "${mode_args[@]}" \
      --workers=1 \
      --output="$out_dir" \
      --reporter=line,json 2>&1 | sed "s|^|${PREFIX} |"
  return "${PIPESTATUS[0]}"
}

# The owner shard runs the empty-db files first, named one by one, so no dependency runs them again elsewhere.
if [ -s "$ARTIFACTS_DIR/plan-empty-db.txt" ]; then
  log "visual: this shard runs the empty-db-dark files"
  cat "$ARTIFACTS_DIR/plan-empty-db.txt" "$ARTIFACTS_DIR/plan-visual.txt" > "$ARTIFACTS_DIR/plan-visual-all.txt"
fi

# Whether a plan file holds a spec; with no plan file, --shard decides.
holds_specs() { [ ! -f "$1" ] || grep -q '[^[:space:]]' "$1"; }

# Each group runs on a new backend, so it sees nothing another one stored. The summary is the host aggregator's timing source.
FAILED_GROUPS=()
FIRST_GROUP=1
echo "shard=${SHARD_INDEX}/${SHARD_TOTAL}" > "$ARTIFACTS_DIR/summary.txt"
for group in "${GROUPS_IN_ORDER[@]}"; do
  group_exit=0
  group_elapsed=0
  if runs_group "$group"; then
    plan_file="$ARTIFACTS_DIR/plan-${group}.txt"
    args=(--config="${CONFIG_OF[$group]}")
    if [ "$group" = "visual" ] && [ "$PLAN_MODE" != "fallback" ]; then
      args+=(--no-deps)
      if [ -f "$ARTIFACTS_DIR/plan-visual-all.txt" ]; then
        plan_file="$ARTIFACTS_DIR/plan-visual-all.txt"
      fi
    fi
    if holds_specs "$plan_file"; then
      if [ "$FIRST_GROUP" -eq 0 ]; then
        stop_backend
        start_backend
        wait_for_url backend "http://127.0.0.1:${BE_PORT}/health" || exit 1
        cd /workspace/tests/e2e || exit 1
      fi
      FIRST_GROUP=0
    fi
    mkdir -p "$ARTIFACTS_DIR/${group}-results"
    group_start=$(date +%s)
    run_phase "$group" "$plan_file" "$ARTIFACTS_DIR/${group}-report.json" "$ARTIFACTS_DIR/${group}-results" "${args[@]}"
    group_exit=$?
    group_elapsed=$(( $(date +%s) - group_start ))
    log "${group} finished in ${group_elapsed}s (exit ${group_exit})"
  fi
  {
    echo "${group}_seconds=${group_elapsed}"
    echo "${group}_exit=${group_exit}"
  } >> "$ARTIFACTS_DIR/summary.txt"
  [ "$group_exit" -eq 0 ] || FAILED_GROUPS+=("${group}=${group_exit}")
done

if [ "${#FAILED_GROUPS[@]}" -gt 0 ]; then
  log "shard failed (${FAILED_GROUPS[*]})"
  exit 1
fi

log "shard passed"
exit 0
