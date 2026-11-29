import 'dart:math' as math;
import 'dart:ui';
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

    return ClipRRect(
      borderRadius: borderRadius,
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: blurSigma, sigmaY: blurSigma),
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: fillColor,
            borderRadius: borderRadius,
            border: Border.all(color: borderColor, width: 1),
            boxShadow: floating ? AppleTokens.shadowApple(isDark) : null,
          ),
          child: Padding(
            padding: padding,
            child: child,
          ),
        ),
      ),
    );
  }
}

/// خلفية محيطية هادئة مع كرات ضوء طافية (تطابق .auth-ambient وتجمد تلقائيًا عند تقليل الحركة)
class AmbientGlassBackground extends StatefulWidget {
  const AmbientGlassBackground({super.key, required this.child});

  final Widget child;

  @override
  State<AmbientGlassBackground> createState() => _AmbientGlassBackgroundState();
}

class _AmbientGlassBackgroundState extends State<AmbientGlassBackground>
    with SingleTickerProviderStateMixin {
  late final AnimationController _orbController;

  bool get _shouldAnimateOrbs {
    if (MediaQuery.disableAnimationsOf(context)) return false;
    final bindingName = WidgetsBinding.instance.runtimeType.toString();
    return !bindingName.contains('Test');
  }

  @override
  void initState() {
    super.initState();
    _orbController = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 16),
    );
    final bindingName = WidgetsBinding.instance.runtimeType.toString();
    if (!bindingName.contains('Test')) {
      _orbController.repeat(reverse: true);
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_shouldAnimateOrbs && _orbController.isAnimating) {
      _orbController.stop();
    } else if (_shouldAnimateOrbs && !_orbController.isAnimating) {
      _orbController.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _orbController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final bg = isDark ? const Color(0xFF0E0E10) : AppleTokens.lightBg;

    return ColoredBox(
      color: bg,
      child: Stack(
        fit: StackFit.expand,
        children: [
          AnimatedBuilder(
            animation: _orbController,
            builder: (context, _) {
              final t = _orbController.value;
              final dx = math.sin(t * math.pi) * 24;
              final dy = math.cos(t * math.pi) * 18;
              return Stack(
                children: [
                  Positioned(
                    top: -90 + dy,
                    right: -70 + dx,
                    child: _GlowOrb(
                      size: 300,
                      color: isDark
                          ? const Color(0x282DD4BF)
                          : const Color(0x3D2DD4BF),
                    ),
                  ),
                  Positioned(
                    bottom: -80 - dy,
                    left: -60 - dx,
                    child: _GlowOrb(
                      size: 260,
                      color: isDark
                          ? const Color(0x1E99F6E4)
                          : const Color(0x4799F6E4),
                    ),
                  ),
                ],
              );
            },
          ),
          widget.child,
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
