import 'dart:async';
import 'dart:ui' show PlatformDispatcher;
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import '../api/api_client.dart';
import 'firebase_bootstrap.dart';

class PlatformPushService {
  const PlatformPushService();

  Future<void> registerIfPlatformAdmin(ZQrApiClient api) async {
    try {
      final role = await api.readRole();
      if (role != 'platform_admin') return;
      await initializeFirebase();
      final messaging = FirebaseMessaging.instance;
      await messaging.requestPermission(
        alert: true,
        badge: true,
        sound: true,
        provisional: false,
      );
      await messaging.setForegroundNotificationPresentationOptions(
        alert: true,
        badge: true,
        sound: true,
      );
      final token = await messaging.getToken();
      if (token == null || token.length < 20) return;
      await api.registerPlatformAdminFcmToken(
        token,
        platform: defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android',
      );
    } catch (_) {
      // Firebase may not be configured in local preview or widget tests.
    }
  }

  StreamSubscription<RemoteMessage>? listenForegroundAlerts(void Function(String title, String body) onAlert) {
    try {
      return FirebaseMessaging.onMessage.listen((RemoteMessage message) {
        final isEnglish = PlatformDispatcher.instance.locale.languageCode == 'en';
        final fallbackTitle = isEnglish ? 'Platform admin alert' : 'إشعار إدارة المنصة';
        final title = message.notification?.title ?? '${message.data['title'] ?? fallbackTitle}';
        final body = message.notification?.body ?? '${message.data['body'] ?? ''}';
        onAlert(title, body);
      });
    } catch (_) {
      return null;
    }
  }
}
