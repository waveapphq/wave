#!/bin/bash
# Build the WAVE CI container image of this tree, named by a hash of the files its build reads.
# Builds only when that image is missing; a clone with other dependencies gets its own image.

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
# shellcheck source=image-names.sh
source "$SCRIPT_DIR/image-names.sh"
IMAGE_NAME="$(wave_ci_image)"

echo "🔨 WAVE CI container image..."
echo "Image name: $IMAGE_NAME"
echo "Project root: $PROJECT_ROOT"
echo ""

# Build from project root so we can COPY backend/ and scripts/
cd "$PROJECT_ROOT"

# CI runs mount the project root over /workspace, so the host's wheel cache is the one tests read
./scripts/lib/fetch-remote-wheels.sh

wave_image_build "$IMAGE_NAME" -f scripts/images/Containerfile .

echo ""
echo "✅ CI image ready: $IMAGE_NAME"
echo ""
echo "📝 Dependencies pre-installed:"
echo "  - Python packages from backend/pyproject.toml"
echo "  - Remote-host wheels from backend/vendor/wheels.lock, fetched into backend/vendor/wheels/"
