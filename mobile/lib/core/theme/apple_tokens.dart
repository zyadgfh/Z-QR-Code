import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// التوكنات المركزية لنظام التصميم — مطابقة 100% لتوكنات الويب (client/src/index.css):
/// - أسطح هادئة: #F5F5F7 (فاتح) / #1C1C1E (داكن)
/// - لون تمييز زجاجي واحد: Blue #2563EB (فاتح) / #60A5FA (داكن)
/// - حواف ناعمة بأسلوب Apple HIG + خط Cairo المتجاوب مع العربية والإنجليزية
class AppleTokens {
  AppleTokens._();

  // Light palette
  static const Color lightBg = Color(0xFFF5F5F7);
  static const Color lightSurface = Color(0xFFFFFFFF);
  static const Color lightSurface2 = Color(0xFFF5F5F7);
  static const Color lightSurface3 = Color(0xFFEBEBED);
  static const Color lightText = Color(0xFF1D1D1F);
  static const Color lightText2 = Color(0xFF48484D);
  static const Color lightTextMuted = Color(0xFF8E8E93);
  static const Color lightBorder = Color(0x12000000);
  static const Color lightAccent = Color(0xFF2563EB);
  static const Color lightAccentStrong = Color(0xFF1D4ED8);

  // Dark palette
  static const Color darkBg = Color(0xFF1C1C1E);
  static const Color darkSurface = Color(0xFF2C2C2E);
  static const Color darkSurface2 = Color(0xFF1C1C1E);
  static const Color darkSurface3 = Color(0xFF3A3A3C);
  static const Color darkText = Color(0xFFF2F2F7);
  static const Color darkText2 = Color(0xFFD1D1D6);
  static const Color darkTextMuted = Color(0xFF8E8E93);
  static const Color darkBorder = Color(0x17FFFFFF);
  static const Color darkAccent = Color(0xFF60A5FA);
  static const Color darkAccentStrong = Color(0xFF93C5FD);

  // Semantic colors
  static const Color success = Color(0xFF16A34A);
  static const Color warning = Color(0xFFF59E0B);
  static const Color danger = Color(0xFFDC2626);
  static const Color lightWarning = warning;
  static const Color lightDanger = danger;
  static const Color darkTextPrimary = darkText;

  static ThemeData lightTheme({bool useNetworkFonts = false}) =>
      buildTheme(Brightness.light, useNetworkFonts: useNetworkFonts);

  static ThemeData darkTheme({bool useNetworkFonts = false}) =>
      buildTheme(Brightness.dark, useNetworkFonts: useNetworkFonts);

  static const double radiusCard = 24.0;
  static const double radiusSheet = 28.0;
  static const double radiusControl = 16.0;

  static List<BoxShadow> shadowApple(bool isDark) => isDark
      ? const [
          BoxShadow(color: Color(0x59000000), blurRadius: 2, offset: Offset(0, 1)),
          BoxShadow(color: Color(0x73000000), blurRadius: 24, offset: Offset(0, 8)),
        ]
      : const [
          BoxShadow(color: Color(0x0A000000), blurRadius: 2, offset: Offset(0, 1)),
          BoxShadow(color: Color(0x0F000000), blurRadius: 24, offset: Offset(0, 8)),
        ];

  static ThemeData buildTheme(Brightness brightness, {bool useNetworkFonts = true}) {
    final isDark = brightness == Brightness.dark;
    final bg = isDark ? darkBg : lightBg;
    final surface = isDark ? darkSurface : lightSurface;
    final accent = isDark ? darkAccent : lightAccent;
    final textPrimary = isDark ? darkText : lightText;
    final textSecondary = isDark ? darkText2 : lightText2;

    final baseScheme = ColorScheme.fromSeed(
      seedColor: accent,
      brightness: brightness,
      primary: accent,
      surface: surface,
      onSurface: textPrimary,
    );

    final baseText = Typography.material2021().black.apply(
          bodyColor: textPrimary,
          displayColor: textPrimary,
        );

    final textTheme = useNetworkFonts
        ? GoogleFonts.cairoTextTheme(baseText)
        : baseText;

    return ThemeData(
      useMaterial3: true,
      brightness: brightness,
      scaffoldBackgroundColor: bg,
      colorScheme: baseScheme,
      textTheme: textTheme.copyWith(
        headlineMedium: textTheme.headlineMedium?.copyWith(
          fontWeight: FontWeight.w900,
          letterSpacing: -0.4,
          color: textPrimary,
        ),
        titleLarge: textTheme.titleLarge?.copyWith(
          fontWeight: FontWeight.w800,
          letterSpacing: -0.25,
          color: textPrimary,
        ),
        titleMedium: textTheme.titleMedium?.copyWith(
          fontWeight: FontWeight.w800,
          color: textPrimary,
        ),
        bodyMedium: textTheme.bodyMedium?.copyWith(
          fontWeight: FontWeight.w600,
          color: textSecondary,
        ),
      ),
      cardTheme: CardThemeData(
        color: surface,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(radiusCard),
          side: BorderSide(color: isDark ? darkBorder : lightBorder),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: surface,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radiusControl),
          borderSide: BorderSide(color: isDark ? darkBorder : lightBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radiusControl),
          borderSide: BorderSide(color: isDark ? darkBorder : lightBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radiusControl),
          borderSide: BorderSide(color: accent, width: 1.6),
        ),
      ),
    );
  }
}
