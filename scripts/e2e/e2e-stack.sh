#!/bin/bash
# WAVE E2E real-service stack controller (test-only).
#
# Owns the compose-orchestrated real-service stack (real sshd + interpreters, a
# nested jump host, a stdout-banner host, a broken-interpreter host, HTTP
# targets, a TLS matrix, forward proxies, two kwok Kubernetes API clusters, a
# path-prefix gateway in front of the published one, a Kubernetes API
# fault-injection stub, raw TCP/UDP echo targets, PostgreSQL, MariaDB, Oracle and
# SQL Server databases, an OpenSearch node, a path-prefix gateway in front of
# it and an OCI registry) that the integration specs run against. Wraps
# docker-compose talking to the rootless podman API socket and hides two podman
# 3.4.x quirks:
#   1. The stack network is pre-created via `podman network create` and its CNI
#      conflist cniVersion is patched 1.0.0 -> 0.4.0 (podman writes a version its
#      own firewall plugin rejects); compose.yaml declares the network external.
#   2. Service images are built with `podman build` (compose only references them
#      by tag) so nothing depends on compose build over the socket. Each tag is a
#      hash of the files its build reads (scripts/images/image-names.sh), so every
#      clone runs the services of its own tree.
# `up` fetches the remote host wheels first and stops when that fails.
#
# Usage:
#   scripts/e2e/e2e-stack.sh build              # build the missing service images
#   scripts/e2e/e2e-stack.sh up [--wait] [svc]  # start all (or listed) services
#   scripts/e2e/e2e-stack.sh down               # stop + remove containers/volumes
#   scripts/e2e/e2e-stack.sh status             # compose ps
#
# CI brings the stack up before shards and tears it down on exit when the run holds
# integration specs (see scripts/gate/15-playwright.sh). Local single-test runs bring up
# only what they need (a targeted run: only the services of its specs). `up` on a running stack
# recreates only the services it starts whose image changed, which wipes what their containers held.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
SERVICES_DIR="$PROJECT_ROOT/tests/e2e/services"
COMPOSE_FILE="$SERVICES_DIR/compose.yaml"

PROJECT="wave-e2e"
NET="wave-e2e-net"
# shellcheck source=../images/image-names.sh
source "$PROJECT_ROOT/scripts/images/image-names.sh"

# Each service image's name, exported as WAVE_E2E_IMAGE_<SERVICE> for compose.yaml.
image_var() { local name="${1^^}"; echo "WAVE_E2E_IMAGE_${name//-/_}"; }
for build in "${WAVE_SERVICE_BUILDS[@]}"; do
  read -r service file context <<< "$build"
  image="$(wave_service_image "$service" "$file" "$context")"
  export "$(image_var "$service")=$image"
done

# All compose services. Container names are wave-e2e-<service> (set in compose.yaml).
# Every sshd-* variant and nested-sshd reuse the sshd image; http-echo
# reuses the http-target image; http-proxy-auth reuses the http-proxy image;
# kwok-internal reuses the kwok image; netcat-echo reuses the netcat-target image.
# So no variant adds a build here, only a name below.
ALL_SERVICES=(sshd sshd-no-sftp sshd-no-fwd sshd-banner sshd-badpy sshd-noexec sshd-nossl sshd-oldglibc nested-sshd http-target http-echo tls-lab http-proxy http-proxy-auth kwok kwok-internal k8s-gateway k8s-stub netcat-target netcat-echo postgres mariadb oracle mssql opensearch opensearch-gateway oci-registry)

DOCKER_HOST_SOCK="unix://${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/podman/podman.sock"
export DOCKER_HOST="$DOCKER_HOST_SOCK"

# ---------------------------------------------------------------------------
# docker-compose binary discovery (static v2 binary over the podman socket).
# ---------------------------------------------------------------------------
if command -v docker-compose >/dev/null 2>&1; then
  COMPOSE_BIN="$(command -v docker-compose)"
elif [ -x "$HOME/.local/bin/docker-compose" ]; then
  COMPOSE_BIN="$HOME/.local/bin/docker-compose"
else
  echo "❌ docker-compose not found (expected in PATH or ~/.local/bin)." >&2
  echo "   Install the docker-compose v2 static binary to ~/.local/bin/docker-compose (github.com/docker/compose releases)." >&2
  exit 1
fi

compose() { "$COMPOSE_BIN" -p "$PROJECT" -f "$COMPOSE_FILE" "$@"; }

# ---------------------------------------------------------------------------
# Network: pre-create + cniVersion patch (quirk 1).
# ---------------------------------------------------------------------------
ensure_net() {
  if ! podman network exists "$NET" 2>/dev/null; then
    podman network create "$NET" >/dev/null
  fi
  local conflist="$HOME/.config/cni/net.d/${NET}.conflist"
  if [ -f "$conflist" ] && grep -q '"cniVersion": "1.0.0"' "$conflist"; then
    sed -i 's/"cniVersion": "1.0.0"/"cniVersion": "0.4.0"/' "$conflist"
  fi
}

# ---------------------------------------------------------------------------
# Images: build with podman (quirk 2), each only when its name is missing.
# ---------------------------------------------------------------------------
build_images() {
  local build service file context var
  for build in "${WAVE_SERVICE_BUILDS[@]}"; do
    read -r service file context <<< "$build"
    var="$(image_var "$service")"
    wave_image_build "${!var}" -q -f "$PROJECT_ROOT/tests/e2e/$file" "$PROJECT_ROOT/tests/e2e/$context" >/dev/null
  done
  echo "✅ Images ready."
}

# ---------------------------------------------------------------------------
# Health: run each container's own healthcheck on demand until it passes.
# ---------------------------------------------------------------------------
wait_health() {
  local svc="$1" container="wave-e2e-$1" deadline=$(( SECONDS + 90 ))
  while [ "$SECONDS" -lt "$deadline" ]; do
    if podman healthcheck run "$container" >/dev/null 2>&1; then
      echo "  ✅ $svc healthy"
      return 0
    fi
    sleep 1
  done
  echo "  ❌ $svc did not become healthy in 90s" >&2
  podman logs --tail 30 "$container" 2>&1 | sed 's/^/     /' || true
  return 1
}

wait_all() {
  local svcs=("$@")
  [ "${#svcs[@]}" -eq 0 ] && svcs=("${ALL_SERVICES[@]}")
  local svc
  for svc in "${svcs[@]}"; do wait_health "$svc"; done
}

# ---------------------------------------------------------------------------
# Commands.
# ---------------------------------------------------------------------------
cmd_up() {
  local wait=0 svcs=()
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --wait) wait=1 ;;
      *) svcs+=("$1") ;;
    esac
    shift
  done
  if ! "$PROJECT_ROOT/scripts/lib/fetch-remote-wheels.sh"; then
    echo "❌ The remote host wheels could not be fetched; the stack was not started." >&2
    exit 1
  fi
  ensure_net
  build_images
  compose up -d "${svcs[@]}"
  if [ "$wait" -eq 1 ]; then wait_all "${svcs[@]}"; fi
}

cmd_down() { compose down -v >/dev/null 2>&1 || true; echo "🧹 wave-e2e stack down."; }
cmd_status() { compose ps; }

case "${1:-}" in
  build) build_images ;;
  up) shift; cmd_up "$@" ;;
  down) cmd_down ;;
  status) cmd_status ;;
  *)
    echo "Usage: $0 {build|up [--wait] [svc...]|down|status}" >&2
    exit 2
    ;;
esac
