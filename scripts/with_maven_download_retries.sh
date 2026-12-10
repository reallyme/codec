#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
#
# SPDX-License-Identifier: MIT OR Apache-2.0

set -euo pipefail

if [[ "$#" -eq 0 ]]; then
  printf 'maven-retry-missing-command\n' >&2
  exit 2
fi

retry_directory="$(mktemp -d)"
trap 'rm -rf "$retry_directory"' EXIT
readonly retry_log="$retry_directory/download.log"

for attempt in 1 2 3; do
  set +e
  "$@" 2>&1 | tee "$retry_log"
  result_codes=("${PIPESTATUS[@]}")
  set -e
  if [[ "${result_codes[1]}" -ne 0 ]]; then
    exit "${result_codes[1]}"
  fi
  command_exit="${result_codes[0]}"
  if [[ "$command_exit" -eq 0 ]]; then
    exit 0
  fi
  # Rate limiting can disable a repository for the remainder of a Gradle build,
  # producing secondary lock errors. Retry the identical command only for an
  # explicit 429 from Maven Central; verification and compilation failures keep
  # their original exit status and never authorize different dependency versions.
  if ! grep -Fq 'Received status code 429 from server: Too Many Requests' "$retry_log" \
    || ! grep -Eq "Could not (GET|HEAD) 'https://(repo\\.maven\\.apache\\.org|repo1\\.maven\\.org)/maven2/" "$retry_log" \
    || [[ "$attempt" -eq 3 ]]; then
    exit "$command_exit"
  fi
  case "$attempt" in
    1) delay_seconds=30 ;;
    2) delay_seconds=60 ;;
  esac
  printf 'Maven Central download rate limited; retrying in %s seconds.\n' "$delay_seconds" >&2
  sleep "$delay_seconds"
done
