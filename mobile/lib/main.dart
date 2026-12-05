import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'dart:async';
import 'core/notifications/firebase_bootstrap.dart';
import 'app.dart';


Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // عرض من الحافة للحافة (Edge-to-Edge) متوافق مع Android 15 (SDK 35) و iOS
  SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      systemNavigationBarColor: Colors.transparent,
    ),
  );

  runApp(const ZQrCodeApp());
  unawaited(initializeFirebase());
}
