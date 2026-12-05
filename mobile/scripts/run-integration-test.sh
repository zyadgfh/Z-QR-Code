#!/usr/bin/env bash
# Surface a useful diagnostic in the Actions summary without exposing secrets.
set -o pipefail
log_file="${RUNNER_TEMP:-/tmp}/zqr-integration-test.log"
if ! flutter test "$@" integration_test/auth_session_test.dart 2>&1 | tee "$log_file"; then
  excerpt="$(tail -n 100 "$log_file" | tr '\r\n' '  ' | cut -c1-10000 | sed 's/%/%25/g')"
  echo "::error title=Mobile integration test failed::$excerpt"
  exit 1
fi
