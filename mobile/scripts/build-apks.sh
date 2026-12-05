#!/usr/bin/env bash
# بناء نسختي APK الموقّعتين لمنصة Z-QR-Code:
# 1) نسخة العملاء والكافيهات المشتركة (com.zqrmenu.app) -> lib/main.dart
# 2) نسخة السوبر أدمن الحصرية (com.zqrmenu.admin) -> lib/main_admin.dart
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOBILE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
API_URL="${API_BASE_URL:-https://z-qr-menu.vercel.app}"

cd "${MOBILE_DIR}"
flutter pub get

echo "==> [1/2] بناء APK العملاء والكافيهات المشتركة (subscriber: com.zqrmenu.app)..."
flutter build apk --release \
  --flavor subscriber \
  -t lib/main.dart \
  --dart-define=API_BASE_URL="${API_URL}"
cp build/app/outputs/flutter-apk/app-subscriber-release.apk \
   build/app/outputs/flutter-apk/Z-QR-Menu-Subscribers-v1.2.0-release.apk

echo "==> [2/2] بناء APK السوبر أدمن الحصري (superadmin: com.zqrmenu.admin)..."
flutter build apk --release \
  --flavor superadmin \
  -t lib/main_admin.dart \
  --dart-define=API_BASE_URL="${API_URL}"
cp build/app/outputs/flutter-apk/app-superadmin-release.apk \
   build/app/outputs/flutter-apk/Z-QR-SuperAdmin-v1.2.0-release.apk

echo "==> اكتمل بناء النسختين بنجاح:"
ls -lh \
  build/app/outputs/flutter-apk/Z-QR-Menu-Subscribers-v1.2.0-release.apk \
  build/app/outputs/flutter-apk/Z-QR-SuperAdmin-v1.2.0-release.apk
