import 'package:flutter/material.dart';
import 'apple_tokens.dart';

/// أسطح Liquid Glass الزجاجية (تطابق .glass و .glass-float و .auth-glass في الويب)
class LiquidGlassSurface extends StatelessWidget {
  const LiquidGlassSurface({
    super.key,
    required this.child,
    this.blurSigma = 22.0,
    this.borderRadius = const BorderRadius.all(Radius.circular(24)),
    this.padding = const EdgeInsets.all(16),
    this.floating = false,
  });

  final Widget child;
  final double blurSigma;
  final BorderRadius borderRadius;
  final EdgeInsetsGeometry padding;
  final bool floating;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final fillColor = isDark
        ? (floating ? const Color(0xD12C2C2E) : const Color(0xB81C1C1E))
        : (floating ? const Color(0xD1FFFFFF) : const Color(0xB8FFFFFF));
    final borderColor = isDark ? const Color(0x18FFFFFF) : const Color(0x14000000);

    // A translucent tinted surface avoids repeated full-screen backdrop blur
    // while scrolling or animating on lower-end devices.
    return Container(
      decoration: BoxDecoration(
        color: fillColor,
        borderRadius: borderRadius,
        border: Border.all(color: borderColor, width: 1),
        boxShadow: floating ? AppleTokens.shadowApple(isDark) : null,
      ),
      padding: padding,
      child: child,
    );
  }
}

/// Static ambient background: no continuous repaints behind glass surfaces.
class AmbientGlassBackground extends StatelessWidget {
  const AmbientGlassBackground({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return ColoredBox(
      color: isDark ? const Color(0xFF0E0E10) : AppleTokens.lightBg,
      child: Stack(
        fit: StackFit.expand,
        children: [
          Positioned(
            top: -72,
            right: -70,
            child: _GlowOrb(size: 300, color: isDark ? const Color(0x2860A5FA) : const Color(0x3D60A5FA)),
          ),
          Positioned(
            bottom: -98,
            left: -60,
            child: _GlowOrb(size: 260, color: isDark ? const Color(0x1E93C5FD) : const Color(0x4793C5FD)),
          ),
          child,
        ],
      ),
    );
  }
}

class _GlowOrb extends StatelessWidget {
  const _GlowOrb({required this.size, required this.color});

  final double size;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          gradient: RadialGradient(
            colors: [color, color.withValues(alpha: 0)],
          ),
        ),
      ),
    );
  }
}
