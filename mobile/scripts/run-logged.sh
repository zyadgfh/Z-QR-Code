#!/usr/bin/env bash
# Keep the end of the failing command in the GitHub Actions check annotations.
set -o pipefail
log_file="${RUNNER_TEMP:-/tmp}/zqr-command.log"
if ! "$@" 2>&1 | tee "$log_file"; then
  excerpt="$(tail -n 40 "$log_file" | tail -c 9000 | tr '\r\n' '  ' | sed 's/%/%25/g')"
  echo "::error title=Mobile simulator command failed::$excerpt"
  exit 1
fi
