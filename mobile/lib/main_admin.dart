import 'dart:async';
import 'core/notifications/firebase_bootstrap.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'app.dart';

/// نقطة الإقلاع المخصصة حصريًا لنسخة APK السوبر أدمن (com.zqrmenu.admin)
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      systemNavigationBarColor: Colors.transparent,
      systemNavigationBarDividerColor: Colors.transparent,
    ),
  );

  runApp(const ZQrCodeApp(edition: AppEdition.superAdmin));
  unawaited(initializeFirebase());
}
