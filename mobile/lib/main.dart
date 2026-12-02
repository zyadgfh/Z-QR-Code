import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:firebase_core/firebase_core.dart';
import 'app.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  try {
    await Firebase.initializeApp();
  } catch (_) {
    // تُضبط google-services.json في بيئة الإصدار؛ غيابها لا يمنع وضع المعاينة أو الاختبارات.
  }

  // عرض من الحافة للحافة (Edge-to-Edge) متوافق مع Android 15 (SDK 35) و iOS
  await SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      systemNavigationBarColor: Colors.transparent,
    ),
  );

  runApp(const ZQrCodeApp());
}
