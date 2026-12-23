#!/usr/bin/env bash
# Run the visual snapshot tests inside the same Playwright image CI uses, so fonts and
# rendering match CI exactly. Build first (`npm run build` at the repo root) and have
# PostgreSQL reachable on 127.0.0.1:5432 (or set E2E_ADMIN_DATABASE_URL).
#   bash e2e/visual-docker.sh                      # check against the baselines
#   bash e2e/visual-docker.sh --update-snapshots   # regenerate the baselines
set -euo pipefail
cd "$(dirname "$0")/../../.."
IMAGE="mcr.microsoft.com/playwright:v1.63.0-noble" # keep in step with @playwright/test and ci.yml
docker run --rm --network host \
  -v "$PWD":/repo -w /repo/apps/web \
  -e PW_VISUAL=1 \
  -e E2E_ADMIN_DATABASE_URL="${E2E_ADMIN_DATABASE_URL:-postgres://postgres@127.0.0.1:5432/postgres}" \
  "$IMAGE" npx playwright test --project=visual-phone --project=visual-desktop --trace off "$@"
