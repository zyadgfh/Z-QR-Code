# قواعد R8 / ProGuard الآمنة للإنتاج (تقلل حجم الحزمة وتحافظ على التوقيع وتمنع أعطال الانعكاس)
-keep class io.flutter.app.** { *; }
-keep class io.flutter.plugin.** { *; }
-keep class io.flutter.util.** { *; }
-keep class io.flutter.view.** { *; }
-keep class io.flutter.** { *; }
-keep class io.flutter.plugins.** { *; }

# تشفير الجلسات الآمن (Google Tink / Android Keystore في flutter_secure_storage)
-keep class com.google.crypto.tink.** { *; }
-dontwarn com.google.crypto.tink.**
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.animal_sniffer.**

# ماسح الكاميرا لرموز QR فقط (MLKit Barcode Scanning)
-keep class com.google.mlkit.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_barcode.** { *; }
-dontwarn com.google.mlkit.**
-dontwarn com.google.android.odml.**
-dontwarn com.google.android.gms.**
-dontwarn androidx.camera.**
-dontwarn androidx.window.**
-ignorewarnings

# إزالة سجلات التصحيح الحساسة في نسخة الإنتاج
-assumenosideeffects class android.util.Log {
    public static int d(...);
    public static int v(...);
}
