import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:firebase_core/firebase_core.dart';
import 'app.dart';

/// إعداد Firebase عبر --dart-define بدل google-services.json، بما يسمح
/// لكل بيئة (staging أو الإنتاج) بالبناء على مشروع Firebase منفصل دون
/// خلط الملفات في المستودع. تتطلب القيم الأربعة الأولى معًا؛ غيابها يُبقي
/// المسار الافتراضي (google-services.json أو لا شيء في المعاينة والاختبارات).
FirebaseOptions? firebaseOptionsFromDefines() {
  const apiKey = String.fromEnvironment('FIREBASE_API_KEY');
  const appId = String.fromEnvironment('FIREBASE_APP_ID');
  const projectId = String.fromEnvironment('FIREBASE_PROJECT_ID');
  const senderId = String.fromEnvironment('FIREBASE_MESSAGING_SENDER_ID');
  const storageBucket = String.fromEnvironment('FIREBASE_STORAGE_BUCKET');
  if (apiKey.isEmpty || appId.isEmpty || projectId.isEmpty || senderId.isEmpty) {
    return null;
  }
  return FirebaseOptions(
    apiKey: apiKey,
    appId: appId,
    messagingSenderId: senderId,
    projectId: projectId,
    storageBucket: storageBucket.isEmpty ? null : storageBucket,
  );
}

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
    // تُضبط google-services.json أو قيم dart-define في بيئة الإصدار؛
    // غيابها لا يمنع وضع المعاينة أو الاختبارات.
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
