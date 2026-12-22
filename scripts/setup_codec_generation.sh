#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
#
# SPDX-License-Identifier: MIT OR Apache-2.0

set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
# The operator-reviewed toolchain must remain independent of proposed changes
# to generator code, dependency locks, output paths and plugin configuration.
revision=69dba9a0681daabf1aba97b288a18fe9d7ae137c
case "$1" in
  --ci)
    : "${RUNNER_TEMP:?}" "${GITHUB_ENV:?}"
    test "$(git -C .release-readiness rev-parse HEAD)" = c77261f6ef3e59caa493cdc4707ad08ecede4df9
    work="$(mktemp -d "$RUNNER_TEMP/codec-tools.XXXXXXXX")"
    mode=--provision
    ;;
  --local)
    [[ -z "${GITHUB_ENV:-}" && -d "$2" ]]
    work="$2"
    mode=--installed
    ;;
  *) exit 1 ;;
esac

repository=.
if ! git cat-file -e "$revision^{commit}" 2>/dev/null; then
  [[ "$1" == --ci ]] || { echo "Missing reviewed generator commit $revision" >&2; exit 1; }
  repository="$work/revisions.git"
  git init --quiet --bare "$repository"
  git -C "$repository" fetch --depth 1 https://github.com/reallyme/codec.git "$revision"
  test "$(git -C "$repository" rev-parse FETCH_HEAD)" = "$revision"
fi
mkdir "$work/approved"
git -C "$repository" archive "$revision" scripts buf.yaml buf.gen.yaml buf.gen.tools.yaml \
  rust-toolchain.toml packages/ts/package.json packages/ts/package-lock.json packages/ts/src/proto.ts |
  tar -xf - -C "$work/approved"

# Readiness uses its own locked compiler to establish source evidence.
if [[ "$1" == --ci ]]; then
  npm ci --prefix .release-readiness --include=dev --ignore-scripts --no-audit --no-fund
fi
"$work/approved/scripts/install_codec_generators.sh" "$mode"
