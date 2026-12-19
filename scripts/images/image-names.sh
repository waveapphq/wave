#!/bin/bash
# The names of the test images. Each tag is a hash of the files its build reads, so every clone
# uses the image that fits its own tree, and a build for one tree never replaces another's image.
#
# Usage: source it for the functions below, or run it to print every image name this tree needs:
#   ./scripts/images/image-names.sh
# ./scripts/images/remove-unused-images.sh removes the project's images that no tree it is told about asks for.

WAVE_IMAGES_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WAVE_E2E_DIR="$WAVE_IMAGES_ROOT/tests/e2e"

# The service images of the E2E stack: service, then its Containerfile and build context, relative to tests/e2e.
WAVE_SERVICE_BUILDS=(
  "sshd services/sshd/Containerfile services/sshd"
  "http-target services/http-target/Containerfile ."
  "tls-lab services/tls-lab/Containerfile ."
  "http-proxy services/http-proxy/Containerfile services/http-proxy"
  "kwok services/kwok/Containerfile services/kwok"
  "k8s-stub services/k8s-stub/Containerfile services/k8s-stub"
  "k8s-gateway services/k8s-gateway/Containerfile ."
  "netcat-target services/netcat-target/Containerfile services/netcat-target"
  "postgres services/postgres/Containerfile ."
  "mariadb services/mariadb/Containerfile ."
  "oracle-tls services/oracle/Containerfile ."
  "mssql services/mssql/Containerfile ."
  "opensearch services/opensearch/Containerfile ."
  "opensearch-gateway services/opensearch-gateway/Containerfile ."
  "oci-registry services/oci-registry/Containerfile ."
)

# A 16 digit hash of the text and of each file under the paths: its path, executable bit and content.
wave_image_hash() { # wave_image_hash <dir> <text> <path relative to dir>...
  local dir="$1" text="$2" path paths=()
  shift 2
  for path in "$@"; do
    path="${path%/}"
    if [ ! -e "$dir/$path" ]; then
      echo "A build input is missing: $dir/$path" >&2
      return 1
    fi
    paths+=("$path")
  done
  (
    set -o pipefail
    cd "$dir" || exit 1
    {
      printf '%s\n' "$text"
      find "${paths[@]}" \( -name node_modules -o -name __pycache__ \) -prune -o -type f -print0 \
        | LC_ALL=C sort -zu | while IFS= read -r -d '' file; do
          if [ -x "$file" ]; then mode=x; else mode=-; fi
          printf '%s %s %s\n' "$mode" "$(sha256sum < "$file" | cut -c1-64)" "$file"
        done
    } | sha256sum | cut -c1-16
  )
}

# The instructions of a Containerfile, one per line, with continued lines joined and comments left out.
wave_containerfile_instructions() { # wave_containerfile_instructions <Containerfile>
  local line instruction="" continued=0 started=0
  while IFS= read -r line || [ -n "$line" ]; do
    if [ "$started" -eq 0 ] && [[ "$line" =~ ^#[[:space:]]*escape[[:space:]]*=[[:space:]]*([^[:space:]]*) ]] \
      && [ "${BASH_REMATCH[1]}" != '\' ]; then
      echo "The build sources of $1 cannot be read: $line" >&2
      return 1
    fi
    if [[ "$line" =~ ^[[:space:]]*(#|$) ]]; then
      continue
    fi
    started=1
    instruction+="$line"
    if [[ "$instruction" =~ ^(.*)\\[[:space:]]*$ ]]; then
      instruction="${BASH_REMATCH[1]}"
      continued=1
      continue
    fi
    printf '%s\n' "$instruction"
    instruction=""
    continued=0
  done < "$1"
  if [ "$continued" -eq 1 ]; then
    echo "The build sources of $1 cannot be read: $instruction" >&2
    return 1
  fi
}

# The source paths of the Containerfile's COPY and ADD lines, relative to its build context. Fails on a
# form whose sources it cannot read with certainty: a heredoc, a variable, a wildcard, a URL, the JSON form.
wave_copy_sources() { # wave_copy_sources <Containerfile>
  local instructions instruction words word keyword sources=() found=()
  instructions="$(wave_containerfile_instructions "$1")" || return 1
  while IFS= read -r instruction; do
    read -r -a words <<< "$instruction"
    keyword="${words[0]:-}"
    keyword="${keyword^^}"
    case "$keyword" in
      COPY | ADD | RUN) ;;
      *) continue ;;
    esac
    if [[ "$instruction" == *"<<"* ]]; then
      echo "The build sources of $1 cannot be read: $instruction" >&2
      return 1
    fi
    if [ "$keyword" = RUN ]; then
      for word in "${words[@]:1}"; do
        case "$word" in
          --mount=*type=cache* | --mount=*type=tmpfs* | --mount=*type=secret* | --mount=*type=ssh*) ;;
          --mount=*)
            echo "The build sources of $1 cannot be read: $instruction" >&2
            return 1
            ;;
        esac
      done
      continue
    fi
    sources=()
    for word in "${words[@]:1}"; do
      case "$word" in
        --from=*) continue 2 ;;
        --from)
          echo "The build sources of $1 cannot be read: $instruction" >&2
          return 1
          ;;
        --*) ;;
        *) sources+=("$word") ;;
      esac
    done
    if [ "${#sources[@]}" -lt 2 ] || [[ "${sources[0]}" == "["* ]]; then
      echo "The build sources of $1 cannot be read: $instruction" >&2
      return 1
    fi
    for word in "${sources[@]:0:${#sources[@]}-1}"; do
      case "$word" in
        *'$'* | *'*'* | *'?'* | *'['* | *'"'* | *"'"* | *'://'* | git@*)
          echo "The build sources of $1 cannot be read: $instruction" >&2
          return 1
          ;;
      esac
      found+=("$word")
    done
  done <<< "$instructions"
  if [ "${#found[@]}" -gt 0 ]; then
    printf '%s\n' "${found[@]}"
  fi
}

# The tables of a pyproject.toml that poetry install reads, as sorted JSON: its tool settings do not count.
wave_pyproject_dependencies() { # wave_pyproject_dependencies <pyproject.toml>
  local python candidate
  if [ ! -f "$1" ]; then
    echo "A build input is missing: $1" >&2
    return 1
  fi
  # tomllib needs Python 3.11 or later, which python3 may not be.
  for candidate in python3 python3.14 python3.13 python3.12 python3.11; do
    if "$candidate" -I -c 'import tomllib' 2> /dev/null; then
      python="$candidate"
      break
    fi
  done
  if [ -z "${python:-}" ]; then
    echo "The dependency tables of $1 could not be read: no Python 3.11 or later on PATH" >&2
    return 1
  fi
  "$python" -I - "$1" <<'PY' || { echo "The dependency tables of $1 could not be read" >&2; return 1; }
import json
import sys
import tomllib

try:
    with open(sys.argv[1], "rb") as handle:
        data = tomllib.load(handle)
    tool = data.get("tool", {})
    if not isinstance(tool, dict):
        raise ValueError("tool is not a table")
    kept = {key: data[key] for key in ("project", "build-system", "dependency-groups") if key in data}
    if "poetry" in tool:
        kept["tool.poetry"] = tool["poetry"]
    if "project" not in kept and "tool.poetry" not in kept:
        raise ValueError("it has no [tool.poetry] or [project] table")
except (OSError, ValueError) as error:
    sys.exit(str(error))
print(json.dumps(kept, sort_keys=True, default=repr))
PY
}

# The CI image: Python, Poetry, Node.js and the backend packages. The source the build copies is deleted in it.
wave_ci_image() {
  local dependencies hash
  dependencies="$(wave_pyproject_dependencies "$WAVE_IMAGES_ROOT/backend/pyproject.toml")" || return 1
  hash="$(wave_image_hash "$WAVE_IMAGES_ROOT" "$dependencies" scripts/images/Containerfile \
    backend/poetry.lock backend/vendor/wheels.lock scripts/lib/fetch-remote-wheels.sh)" || return 1
  printf 'localhost/wave-ci:%s\n' "$hash"
}

# The E2E image: the CI image of this tree with Chromium and Helm.
wave_e2e_image() {
  local base hash
  base="$(wave_ci_image)" || return 1
  hash="$(wave_image_hash "$WAVE_IMAGES_ROOT" "$base" scripts/images/Containerfile.e2e)" || return 1
  printf 'localhost/wave-e2e:%s\n' "$hash"
}

# A service image of the E2E stack: its Containerfile and every file its COPY and ADD lines name.
wave_service_image() { # wave_service_image <service> <Containerfile> <context>, relative to tests/e2e
  local service="$1" file="$2" context="$3" source sources inputs hash
  inputs=("$file")
  sources="$(wave_copy_sources "$WAVE_E2E_DIR/$file")" || return 1
  while IFS= read -r source; do
    [ -z "$source" ] || inputs+=("${context%/}/$source")
  done <<< "$sources"
  hash="$(wave_image_hash "$WAVE_E2E_DIR" "" "${inputs[@]}")" || return 1
  printf 'localhost/wave-e2e-%s:%s\n' "$service" "$hash"
}

# Builds the image under its own name only when it is missing, under a lock named by that name:
# a second caller waits for the first build and then finds the image.
wave_image_build() { # wave_image_build <image> <podman build argument>...
  local image="$1" lock_dir fd code=0
  shift
  podman image exists "$image" && return 0
  if [ -z "${HOME:-}" ]; then
    echo "HOME is not set, so the image build lock cannot be found" >&2
    return 1
  fi
  # One folder for the user, whatever the environment, so every caller shares the lock.
  lock_dir="$HOME/.cache/wave-image-locks"
  mkdir -p "$lock_dir" || return 1
  exec {fd}> "$lock_dir/${image//[\/:]/_}.lock" || return 1
  if ! flock -n "$fd"; then
    echo "⏳ Waiting for another build of $image ..." >&2
    flock "$fd" || code=1
  fi
  if [ "$code" -eq 0 ] && ! podman image exists "$image"; then
    echo "🔨 Building $image ..." >&2
    podman build -t "$image" "$@" || code=$?
  fi
  exec {fd}>&-
  return "$code"
}

# The CI image name of this tree, built first when missing; build output goes to stderr.
wave_ci_image_ready() {
  local image
  image="$(wave_ci_image)" || return 1
  if ! podman image exists "$image"; then
    "$WAVE_IMAGES_ROOT/scripts/images/build-ci-image.sh" >&2 || return 1
  fi
  printf '%s\n' "$image"
}

# The E2E image name of this tree, built first when missing; build output goes to stderr.
wave_e2e_image_ready() {
  local image
  image="$(wave_e2e_image)" || return 1
  if ! podman image exists "$image"; then
    "$WAVE_IMAGES_ROOT/scripts/images/build-e2e-image.sh" >&2 || return 1
  fi
  printf '%s\n' "$image"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  [ "$#" -eq 0 ] || { echo "Usage: $0" >&2; exit 2; }
  set -e
  # Every name first, so a missing input prints none.
  ci="$(wave_ci_image)"
  e2e="$(wave_e2e_image)"
  names=("$ci" "$e2e")
  for build in "${WAVE_SERVICE_BUILDS[@]}"; do
    read -r service file context <<< "$build"
    name="$(wave_service_image "$service" "$file" "$context")"
    names+=("$name")
  done
  printf '%s\n' "${names[@]}"
fi
