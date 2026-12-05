#!/usr/bin/env bash
set -euo pipefail
adb install emulator-apks/subscriber/Z-QR-Menu-Subscribers-v1.2.0-release.apk
adb install emulator-apks/admin/Z-QR-SuperAdmin-v1.2.0-release.apk
bash mobile/scripts/emulator-resume-smoke.sh
cd mobile
bash scripts/run-integration-test.sh --flavor subscriber
bash scripts/run-integration-test.sh --flavor superadmin
