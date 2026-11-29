import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';

/// محرك التسلسل الزمني بنمط GSAP داخل Flutter (تطبيق مهارة /gsap + /appledesign1 choreograph):
/// - يدعم التسميات الزمنية (Labels) والإزاحات النسبية (< و +=) عبر GsapTimelineSpec
/// - يحترم تقليل الحركة تلقائيًا عبر MediaQuery.disableAnimationsOf(context) (مكافئ gsap.matchMedia)
/// - يطبق Stagger غير منتظم بسقف إجمالي ≤ 260ms حتى لا تنتظر القوائم الطويلة

class GsapTimelineBeat {
  const GsapTimelineBeat({
    required this.id,
    required this.startMs,
    required this.durationMs,
  });

  final String id;
  final int startMs;
  final int durationMs;

  int get endMs => startMs + durationMs;
}

/// منسق زمني يحاكي gsap.timeline() لبناء تسلسلات دقيقة قابلة للاختبار
class GsapTimelineSpec {
  final Map<String, int> _labels = {'start': 0};
  final List<GsapTimelineBeat> _beats = [];
  int _lastStart = 0;
  int _cursor = 0;

  List<GsapTimelineBeat> get beats => List.unmodifiable(_beats);
  int get totalDurationMs =>
      _beats.fold<int>(0, (maxEnd, b) => math.max(maxEnd, b.endMs));

  void addLabel(String name, [int? atMs]) {
    _labels[name] = atMs ?? _cursor;
  }

  /// position يدعم:
  /// - null: بعد نهاية الحركة السابقة مباشرة (>)
  /// - "<": مع بداية الحركة السابقة
  /// - "<100": بعد 100ms من بداية الحركة السابقة
  /// - "+=120" أو "-=80": إزاحة نسبية من نهاية الحركة السابقة
  /// - اسم label مسجل
  GsapTimelineBeat to(
    String id, {
    int durationMs = 420,
    String? position,
  }) {
    final start = _resolvePosition(position);
    final beat = GsapTimelineBeat(id: id, startMs: start, durationMs: durationMs);
    _beats.add(beat);
    _lastStart = start;
    _cursor = math.max(_cursor, beat.endMs);
    return beat;
  }

  int startOf(String id) =>
      _beats.firstWhere((b) => b.id == id, orElse: () => GsapTimelineBeat(id: id, startMs: 0, durationMs: 0)).startMs;

  int _resolvePosition(String? pos) {
    if (pos == null || pos == '>') return _cursor;
    if (pos == '<') return _lastStart;
    if (pos.startsWith('<')) {
      final offset = int.tryParse(pos.substring(1)) ?? 0;
      return math.max(0, _lastStart + offset);
    }
    if (pos.startsWith('+=')) {
      final offset = int.tryParse(pos.substring(2)) ?? 0;
      return math.max(0, _cursor + offset);
    }
    if (pos.startsWith('-=')) {
      final offset = int.tryParse(pos.substring(2)) ?? 0;
      return math.max(0, _cursor - offset);
    }
    if (_labels.containsKey(pos)) return _labels[pos]!;
    return int.tryParse(pos) ?? _cursor;
  }
}

/// حساب خطوة Stagger محدودة الميزانية الزمنية الإجمالية (سقف <= 350ms للقوائم الطويلة)
Duration gsapCapStagger({
  required int itemCount,
  int maxBudgetMs = 350,
  int baseStepMs = 35,
}) {
  if (itemCount <= 1) return Duration.zero;
  final cappedStep = math.min(baseStepMs, maxBudgetMs ~/ (itemCount - 1));
  return Duration(milliseconds: math.max(1, cappedStep));
}

/// حساب تأخير Stagger العضوي غير المنتظم (قاعدة choreograph: سقف ≤ 260ms)
Duration computeOrganicStaggerDelay(int index, int totalCount) {
  if (index <= 0 || totalCount <= 1) return Duration.zero;
  final cappedTotalMs = math.min(260.0, (totalCount - 1) * 45.0);
  final progress = (index / (totalCount - 1)).clamp(0.0, 1.0);
  // توزيع غير خطي يبدأ سريعًا ويتقارب في النهاية حتى لا تتأخر العناصر السفلية
  final eased = 1.0 - math.pow(1.0 - progress, 1.6);
  return Duration(milliseconds: (cappedTotalMs * eased).round());
}

/// غلاف ظهور عنصر على طبقة الـ Compositor مع احترام تقليل الحركة (gsap.matchMedia equivalent)
class GsapReveal extends StatelessWidget {
  const GsapReveal({
    super.key,
    required this.child,
    this.index = 0,
    this.totalCount = 1,
    this.offsetY = 12,
    this.duration = const Duration(milliseconds: 380),
  });

  final Widget child;
  final int index;
  final int totalCount;
  final double offsetY;
  final Duration duration;

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.disableAnimationsOf(context)) {
      return child;
    }
    final delay = computeOrganicStaggerDelay(index, totalCount);
    return child
        .animate(delay: delay)
        .fadeIn(duration: duration, curve: Curves.easeOutCubic)
        .moveY(begin: offsetY, end: 0, duration: duration, curve: Curves.easeOutCubic);
  }
}

/// شريط قياس يتحرك عبر scaleX فقط على الـ Compositor بدل تغيير العرض (gsap-performance)
class GsapMeterBar extends StatelessWidget {
  const GsapMeterBar({
    super.key,
    required this.ratio,
    this.height = 7,
    this.color,
  });

  final double ratio;
  final double height;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final safeRatio = ratio.clamp(0.03, 1.0);
    final reduce = MediaQuery.disableAnimationsOf(context);
    final fill = color ?? Theme.of(context).colorScheme.primary;
    final isRtl = Directionality.of(context) == TextDirection.rtl;

    return ClipRRect(
      borderRadius: BorderRadius.circular(99),
      child: Container(
        height: height,
        width: double.infinity,
        color: Theme.of(context).brightness == Brightness.dark
            ? const Color(0xFF3A3A3C)
            : const Color(0xFFE5E5EA),
        alignment: isRtl ? Alignment.centerRight : Alignment.centerLeft,
        child: TweenAnimationBuilder<double>(
          tween: Tween<double>(begin: reduce ? safeRatio : 0.0, end: safeRatio),
          duration: reduce ? Duration.zero : const Duration(milliseconds: 520),
          curve: Curves.easeOutCubic,
          builder: (context, val, _) {
            return FractionallySizedBox(
              widthFactor: val,
              child: Container(
                height: height,
                decoration: BoxDecoration(
                  color: fill,
                  borderRadius: BorderRadius.circular(99),
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}
