#!/bin/bash
# Remove every local test image of this project that this tree and the named clones do not ask for.
#
# Usage: ./scripts/images/remove-unused-images.sh [--dry-run] [<clone root>...]
#   Keeps the images this tree asks for, and those of each clone named. A clone with
#   scripts/images/image-names.sh asks for the names it prints; an older clone, with only
#   scripts/images/build-ci-image.sh, asks for the fixed names its build and stack files hold.
#   Never touches another project's image or an image a container uses.
#   --dry-run lists what it would remove, with sizes, and removes nothing.
# Exit codes: 0 done, 1 an image could not be removed, 2 a usage or setup error (nothing removed).

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=image-names.sh
source "$ROOT/scripts/images/image-names.sh"

# The files of an older clone that name its fixed images.
OLDER_FILES=(scripts/images/build-ci-image.sh scripts/images/build-e2e-image.sh
  scripts/e2e/e2e-stack.sh tests/e2e/services/compose.yaml)

usage() {
  echo "Usage: $0 [--dry-run] [<clone root>...]" >&2
  exit "$1"
}

# The project's images: the repositories image-names.sh gives, each with a fingerprint tag,
# and the fixed names an older tree gives them.
declare -A REPOSITORY FIXED
REPOSITORY[localhost/wave-ci]=1
REPOSITORY[localhost/wave-e2e]=1
FIXED[localhost/wave-ci:latest]=1
FIXED[localhost/wave-e2e:latest]=1
FIXED[localhost/wave-e2e-oracle:latest]=1
for build in "${WAVE_SERVICE_BUILDS[@]}"; do
  read -r service _ <<< "$build"
  REPOSITORY[localhost/wave-e2e-$service]=1
  FIXED[localhost/wave-e2e-$service:latest]=1
done

is_project() { # is_project <name>
  local name="$1"
  [ -n "${FIXED[$name]:-}" ] && return 0
  [[ "$name" =~ ^(.+):([0-9a-f]{16})$ ]] && [ -n "${REPOSITORY[${BASH_REMATCH[1]}]:-}" ]
}

human() { # human <bytes>
  awk -v b="$1" 'BEGIN {
    split("B kB MB GB TB", unit, " ")
    i = 1
    while (b >= 1000 && i < 5) { b /= 1000; i++ }
    if (i == 1) printf "%d B", b; else printf "%.1f %s", b, unit[i]
  }'
}

dry_run=0
clones=()
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry_run=1 ;;
    -h | --help) usage 0 ;;
    -*) usage 2 ;;
    *) clones+=("$arg") ;;
  esac
done

declare -A KEEP
keep_clone() { # keep_clone <clone root>: the names that clone asks for
  local root="$1" names name
  if [ -f "$root/scripts/images/image-names.sh" ]; then
    names="$(bash "$root/scripts/images/image-names.sh")" || {
      echo "The image names of $root could not be read" >&2
      return 1
    }
  elif [ -f "$root/scripts/images/build-ci-image.sh" ]; then
    names="$(cd "$root" && grep -shoE '(localhost/)?wave-(ci|e2e)(-[a-z0-9-]+)?:latest' "${OLDER_FILES[@]}" \
      | sed -E 's#^(localhost/)?#localhost/#')"
  else
    echo "Not a WAVE clone: $root" >&2
    return 1
  fi
  for name in $names; do
    KEEP[$name]=1
  done
}

keep_clone "$ROOT" || exit 2
for clone in "${clones[@]}"; do
  keep_clone "$clone" || exit 2
done

images="$(podman images --no-trunc --format '{{.Repository}}:{{.Tag}} {{.ID}}')" || {
  echo "The local images could not be listed" >&2
  exit 2
}
containers="$(podman ps -a --no-trunc --format '{{.Image}} {{.ImageID}}')" || {
  echo "The containers could not be listed" >&2
  exit 2
}

# The images in removal order: each E2E image before the CI image it is built from, the rest sorted.
removal_order() {
  local name id rank
  while read -r name id; do
    case "${name%:*}" in
      localhost/wave-e2e) rank=0 ;;
      localhost/wave-ci) rank=2 ;;
      *) rank=1 ;;
    esac
    printf '%s %s %s\n' "$rank" "$name" "${id:-}"
  done | LC_ALL=C sort | cut -d' ' -f2-
}

declare -A USED_NAME USED_ID NAMES_OF_ID GOING_OF_ID
while read -r image id; do
  [ -n "$image" ] && USED_NAME[$image]=1
  [ -n "${id:-}" ] && USED_ID[${id#sha256:}]=1
done <<< "$containers"

candidates=()
while read -r name id; do
  [ -n "$name" ] || continue
  id="${id#sha256:}"
  NAMES_OF_ID[$id]=$(( ${NAMES_OF_ID[$id]:-0} + 1 ))
  is_project "$name" || continue
  [ -z "${KEEP[$name]:-}" ] || continue
  if [ -n "${USED_NAME[$name]:-}" ] || [ -n "${USED_ID[$id]:-}" ]; then
    echo "Kept $name: a container uses it"
    continue
  fi
  candidates+=("$name $id")
done < <(removal_order <<< "$images")

code=0
count=0
total=0
verb="Removed"
[ "$dry_run" -eq 0 ] || verb="Would remove"
for candidate in "${candidates[@]}"; do
  read -r name id <<< "$candidate"
  size="$(podman image inspect --format '{{.Size}}' "$name")" || size=0
  if [ "$dry_run" -eq 0 ] && ! podman rmi "$name" > /dev/null; then
    echo "Could not remove $name"
    code=1
    continue
  fi
  count=$((count + 1))
  GOING_OF_ID[$id]=$(( ${GOING_OF_ID[$id]:-0} + 1 ))
  if [ "${GOING_OF_ID[$id]}" -lt "${NAMES_OF_ID[$id]}" ]; then
    echo "$verb $name (0 B, its image keeps another name)"
    continue
  fi
  total=$((total + size))
  echo "$verb $name ($(human "$size"))"
done

noun="images"
[ "$count" -ne 1 ] || noun="image"
# Images share layers, so the sum of their sizes is an upper bound of what is freed.
echo "$verb $count $noun, up to $(human "$total") in all"
exit "$code"
