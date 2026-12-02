import 'package:firebase_messaging/firebase_messaging.dart';
import '../api/api_client.dart';

/// تسجيل FCM خاص بلوحة أدمن المنصة فقط؛ لا يرسل التوكن لأي واجهة أو دور متجر.
class PlatformPushService {
  const PlatformPushService();

  Future<bool> registerIfPlatformAdmin(ZQrApiClient api) async {
    try {
      final role = await api.readRole();
      if (role != 'platform_admin') return false;
      final permission = await FirebaseMessaging.instance.requestPermission(
        alert: true,
        badge: true,
        sound: true,
      );
      if (permission.authorizationStatus == AuthorizationStatus.denied) return false;
      final token = await FirebaseMessaging.instance.getToken();
      if (token == null || token.isEmpty) return false;
      return await api.registerPlatformAdminFcmToken(token);
    } catch (_) {
      // عدم وجود google-services أو إعداد staging لا يمنع تشغيل التطبيق.
      return false;
    }
  }
}
