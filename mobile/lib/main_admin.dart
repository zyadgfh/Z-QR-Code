import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'app.dart';
import 'main.dart' show firebaseOptionsFromDefines;

/// نقطة الإقلاع المخصصة حصريًا لنسخة APK السوبر أدمن (com.zqrmenu.admin)
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  try {
    final options = firebaseOptionsFromDefines();
    if (options != null) {
      await Firebase.initializeApp(options: options);
    } else {
      await Firebase.initializeApp();
    }
  } catch (_) {
    // غياب إعداد Firebase في المعاينة أو الاختبارات لا يعطل إقلاع التطبيق.
  }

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
