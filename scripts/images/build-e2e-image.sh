#!/bin/bash
# Build the WAVE E2E CI container image of this tree: its CI image with Playwright chromium + system deps.
# Builds the CI image first when it is missing, and each image only when it is missing.

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
# shellcheck source=image-names.sh
source "$SCRIPT_DIR/image-names.sh"
BASE_IMAGE="$(wave_ci_image)"
IMAGE_NAME="$(wave_e2e_image)"

"$SCRIPT_DIR/build-ci-image.sh"

echo ""
echo "🔨 WAVE E2E CI container image..."
echo "Base image: $BASE_IMAGE"
echo "Image name: $IMAGE_NAME"
echo "Project root: $PROJECT_ROOT"
echo ""

cd "$PROJECT_ROOT"
wave_image_build "$IMAGE_NAME" --build-arg "CI_IMAGE=$BASE_IMAGE" -f scripts/images/Containerfile.e2e .

echo ""
echo "✅ E2E CI image ready: $IMAGE_NAME"
