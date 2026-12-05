import 'package:firebase_core/firebase_core.dart';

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


Future<void>? _initialization;
Future<void> initializeFirebase() => _initialization ??= _initializeFirebase();

Future<void> _initializeFirebase() async {
  try {
    final options = firebaseOptionsFromDefines();
    if (options != null) {
      await Firebase.initializeApp(options: options);
    } else {
      await Firebase.initializeApp();
    }
  } catch (_) {
    // Firebase is optional in local previews and tests.
  }
}
