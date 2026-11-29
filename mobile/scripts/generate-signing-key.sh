#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# توليد مفتاح توقيع الإنتاج (Upload Keystore RSA-4096) لتطبيق Z-QR Menu
# واستخراج بصمة SHA-256 المطلوبة لـ Google Play App Signing و /.well-known/assetlinks.json
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KEYSTORE_FILE="${SCRIPT_DIR}/../android/app/upload-keystore.jks"
KEY_PROPS="${SCRIPT_DIR}/../android/key.properties"
ALIAS="zqr_upload"

if [[ -f "${KEYSTORE_FILE}" ]]; then
  echo "[WARN] مفتاح التوقيع موجود بالفعل في: ${KEYSTORE_FILE}"
  echo "لعرض بصمة SHA-256 الحالية شغّل:"
  echo "  keytool -list -v -keystore \"${KEYSTORE_FILE}\" -alias \"${ALIAS}\""
  exit 0
fi

read -r -s -p "أدخل كلمة مرور قوية لمخزن المفاتيح (12 حرفًا على الأقل): " STORE_PASS
echo ""
if [[ ${#STORE_PASS} -lt 12 ]]; then
  echo "[ERROR] كلمة المرور قصيرة جدًا (يجب ألا تقل عن 12 حرفًا)."
  exit 1
fi

keytool -genkeypair -v \
  -keystore "${KEYSTORE_FILE}" \
  -alias "${ALIAS}" \
  -keyalg RSA \
  -keysize 4096 \
  -validity 10000 \
  -storepass "${STORE_PASS}" \
  -keypass "${STORE_PASS}" \
  -dname "CN=Z-QR Menu, OU=Mobile Engineering, O=Z-QR Code, L=Cairo, S=Cairo, C=EG"

cat > "${KEY_PROPS}" <<EOF
storePassword=${STORE_PASS}
keyPassword=${STORE_PASS}
keyAlias=${ALIAS}
storeFile=../app/upload-keystore.jks
EOF
chmod 600 "${KEY_PROPS}" "${KEYSTORE_FILE}"

echo ""
echo "[OK] تم توليد مفتاح التوقيع وحفظ الإعدادات محليًا (مستبعدة من Git)."
echo "[KEY] انسخ بصمة SHA-256 التالية وضعها في متغير الخادم ANDROID_SHA256_CERT_FINGERPRINTS:"
keytool -list -v -keystore "${KEYSTORE_FILE}" -alias "${ALIAS}" -storepass "${STORE_PASS}" | grep "SHA256:"
