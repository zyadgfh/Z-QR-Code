#!/usr/bin/env bash
set -euo pipefail
DEVICE_ID=$(xcrun simctl list devices available -j | python3 -c 'import json,sys; d=json.load(sys.stdin); print(next(x["udid"] for devices in d["devices"].values() for x in devices if x["name"].startswith("iPhone")))')
echo "Selected simulator: $DEVICE_ID"
xcrun simctl boot "$DEVICE_ID" || true
xcrun simctl bootstatus "$DEVICE_ID" -b
# Do the cold CocoaPods/Xcode build before flutter test starts its fixed
# integration-test loading timeout. The following test build is incremental.
flutter build ios --simulator --debug --no-codesign -t integration_test/auth_session_test.dart
bash scripts/run-integration-test.sh -d "$DEVICE_ID" --timeout 25m
