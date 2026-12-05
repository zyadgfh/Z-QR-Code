#!/usr/bin/env bash
set -euo pipefail
on_exit() {
  code=$?
  mkdir -p emulator-results
  adb logcat -d > emulator-results/integration-logcat.txt || true
  if [ "$code" -ne 0 ]; then
    errors="$(adb logcat -d -s AndroidRuntime:E libc:F flutter:E '*:S' | tail -n 80 | tail -c 9000 | tr '\r\n' '  ' | sed 's/%/%25/g' || true)"
    echo "::error title=Android runtime diagnostics::$errors"
  fi
}
trap on_exit EXIT
adb install emulator-apks/subscriber/Z-QR-Menu-Subscribers-v1.2.0-release.apk
adb install emulator-apks/admin/Z-QR-SuperAdmin-v1.2.0-release.apk
bash mobile/scripts/emulator-resume-smoke.sh
cd mobile
bash scripts/run-integration-test.sh --flavor subscriber
bash scripts/run-integration-test.sh --flavor superadmin
