import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'app.dart';
import 'core/notifications/firebase_boot.dart';

/// نقطة الإقلاع المخصصة حصريًا لنسخة APK السوبر أدمن (com.zqrmenu.admin)
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await initFirebaseFromEnv();

  SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      systemNavigationBarColor: Colors.transparent,
      systemNavigationBarDividerColor: Colors.transparent,
    ),
  );

  runApp(const ZQrCodeApp(edition: AppEdition.superAdmin));
}
