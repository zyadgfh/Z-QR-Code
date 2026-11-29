import 'dart:math' as math;
import 'dart:ui' show PathMetric;
import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import '../../core/motion/ui_moments_physics.dart';
import '../../core/theme/apple_tokens.dart';

/// أنماط علامة الصح المتجهية المرسومة ذاتيًا (Self-Drawing Vector Checkmark)
enum CheckStyle {
  /// مسار صح متجهي يُرسم تدريجيًا عبر PathMetrics
  stroke,

  /// شارة دائرية ممتلئة بزنبرك + مسار صح مرسوم ذاتيًا
  badge,

  /// شارة احتفالية مع هالة متمددة وشعاعات متجهية (لقبول الطلب وإتمام الدفع)
  celebrate,
}

/// علامة صح متجهية مرسومة ذاتيًا عبر [CustomPainter] و[PathMetric]
/// بديل أصيل لرموز الإيموجي وعلامات الصح النصية الجامدة، مع احترام تقليل الحركة.
class AnimatedStrokeCheck extends StatefulWidget {
  const AnimatedStrokeCheck({
    super.key,
    this.style = CheckStyle.stroke,
    this.size = 20,
    this.color = AppleTokens.lightAccent,
    this.strokeColor = Colors.white,
    this.duration = const Duration(milliseconds: 460),
  });

  final CheckStyle style;
  final double size;
  final Color color;
  final Color strokeColor;
  final Duration duration;

  @override
  State<AnimatedStrokeCheck> createState() => _AnimatedStrokeCheckState();
}

class _AnimatedStrokeCheckState extends State<AnimatedStrokeCheck>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(vsync: this, duration: widget.duration)..forward();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      _ctrl.value = 1.0;
    }
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final reduce = MediaQuery.disableAnimationsOf(context);
    return Semantics(
      excludeSemantics: true,
      child: SizedBox(
        width: widget.size,
        height: widget.size,
        child: AnimatedBuilder(
          animation: _ctrl,
          builder: (context, _) {
            final t = reduce ? 1.0 : _ctrl.value;
            return CustomPaint(
              painter: _CheckPainter(
                progress: t,
                style: widget.style,
                color: widget.color,
                strokeColor: widget.style == CheckStyle.stroke ? widget.color : widget.strokeColor,
              ),
            );
          },
        ),
      ),
    );
  }
}

class _CheckPainter extends CustomPainter {
  const _CheckPainter({
    required this.progress,
    required this.style,
    required this.color,
    required this.strokeColor,
  });

  final double progress;
  final CheckStyle style;
  final Color color;
  final Color strokeColor;

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = math.min(size.width, size.height) / 2;

    if (style == CheckStyle.celebrate && progress > 0.05) {
      final haloT = Curves.easeOutCubic.transform(progress);
      final haloAlpha = (1.0 - haloT).clamp(0.0, 1.0) * 0.45;
      final haloPaint = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = math.max(1.4, size.width * 0.04)
        ..color = color.withValues(alpha: haloAlpha);
      canvas.drawCircle(center, radius * (0.72 + 0.28 * haloT), haloPaint);

      for (var i = 0; i < 6; i++) {
        final angle = (i * math.pi) / 3 - math.pi / 2;
        final inner = radius * (0.68 + 0.14 * haloT);
        final outer = radius * (0.78 + 0.22 * haloT);
        final rayPaint = Paint()
          ..style = PaintingStyle.stroke
          ..strokeCap = StrokeCap.round
          ..strokeWidth = math.max(1.3, size.width * 0.042)
          ..color = color.withValues(alpha: haloAlpha);
        canvas.drawLine(
          Offset(center.dx + math.cos(angle) * inner, center.dy + math.sin(angle) * inner),
          Offset(center.dx + math.cos(angle) * outer, center.dy + math.sin(angle) * outer),
          rayPaint,
        );
      }
    }

    if (style != CheckStyle.stroke) {
      final badgeScale = AppleSprings.tautCurve.transform(progress.clamp(0.0, 1.0));
      final badgeRadius =
          (style == CheckStyle.celebrate ? radius * 0.68 : radius * 0.92) * badgeScale;
      final fillPaint = Paint()
        ..style = PaintingStyle.fill
        ..color = color;
      canvas.drawCircle(center, badgeRadius.clamp(0.0, radius), fillPaint);
    }

    // رسم مسار علامة الصح تدريجيًا عبر PathMetric
    final strokeT = ((progress - (style == CheckStyle.stroke ? 0.0 : 0.18)) /
            (style == CheckStyle.stroke ? 1.0 : 0.82))
        .clamp(0.0, 1.0);
    if (strokeT <= 0) return;

    final easedStroke = Curves.easeOutCubic.transform(strokeT);
    final unit = style == CheckStyle.celebrate ? size.width * 0.68 : size.width;
    final ox = (size.width - unit) / 2;
    final oy = (size.height - unit) / 2;

    final fullPath = Path()
      ..moveTo(ox + unit * 0.27, oy + unit * 0.53)
      ..lineTo(ox + unit * 0.44, oy + unit * 0.69)
      ..lineTo(ox + unit * 0.74, oy + unit * 0.34);

    final metricIterator = fullPath.computeMetrics().iterator;
    if (!metricIterator.moveNext()) return;
    final PathMetric metric = metricIterator.current;
    final partial = metric.extractPath(0, metric.length * easedStroke);

    final checkPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..strokeWidth = math.max(1.8, unit * 0.115)
      ..color = strokeColor;

    canvas.drawPath(partial, checkPaint);
  }

  @override
  bool shouldRepaint(covariant _CheckPainter oldDelegate) {
    return oldDelegate.progress != progress ||
        oldDelegate.style != style ||
        oldDelegate.color != color ||
        oldDelegate.strokeColor != strokeColor;
  }
}

enum KineticPreset { pop, ring, bounce, glide, celestial }

/// أيقونة متجهية حركية موحّدة لتطبيق Flutter (بأسلوب SF Symbols 6 + flutter_animate)
/// جميع الحركات محدودة المدة (Finite) حتى تستقر الشاشة فورًا ولا تستهلك بطارية في الخمول.
class KineticIcon extends StatelessWidget {
  const KineticIcon(
    this.icon, {
    super.key,
    this.size = 18,
    this.color,
    this.preset = KineticPreset.pop,
    this.mirrorInRtl = false,
  });

  final IconData icon;
  final double size;
  final Color? color;
  final KineticPreset preset;
  final bool mirrorInRtl;

  @override
  Widget build(BuildContext context) {
    final isRtl = Directionality.of(context) == TextDirection.rtl;
    Widget child = Icon(icon, size: size, color: color);
    if (mirrorInRtl && isRtl) {
      child = Transform.flip(flipX: true, child: child);
    }

    if (MediaQuery.disableAnimationsOf(context)) {
      return child;
    }

    return switch (preset) {
      KineticPreset.ring => child
          .animate()
          .scaleXY(begin: 0.86, end: 1.0, duration: 240.ms, curve: Curves.easeOutBack)
          .shake(hz: 4, rotation: 0.08, duration: 320.ms),
      KineticPreset.bounce => child
          .animate()
          .moveY(begin: 3, end: 0, duration: 260.ms, curve: Curves.easeOutBack)
          .fadeIn(duration: 180.ms),
      KineticPreset.glide => child
          .animate()
          .moveX(begin: isRtl ? 4 : -4, end: 0, duration: 240.ms, curve: Curves.easeOutCubic)
          .fadeIn(duration: 180.ms),
      KineticPreset.celestial => child
          .animate()
          .rotate(begin: -0.08, end: 0, duration: 280.ms, curve: Curves.easeOutCubic)
          .scaleXY(begin: 0.85, end: 1.0, duration: 260.ms, curve: Curves.easeOutBack),
      KineticPreset.pop => child
          .animate()
          .scaleXY(begin: 0.84, end: 1.0, duration: 240.ms, curve: Curves.easeOutBack)
          .fadeIn(duration: 160.ms),
    };
  }
}

/// شارة نجمة التقييم والولاء المتجهية المتحركة (بدل رمز النجمة النصي أو الإيموجي)
class AnimatedStarBadge extends StatelessWidget {
  const AnimatedStarBadge({
    super.key,
    this.size = 18,
    this.color = const Color(0xFFF59E0B),
  });

  final double size;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return KineticIcon(
      Icons.star_rounded,
      size: size,
      color: color,
      preset: KineticPreset.celestial,
    );
  }
}
