#!/usr/bin/env bash
set -euo pipefail
export ATGV_BUILD_MODE=package ATGV_USER_ISSUES=0
exec bash "${ATGV_SERVER_BUILDER:?Run via run.sh}" "${ATGV_SERVER_REPO:?}"
