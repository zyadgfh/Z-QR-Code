import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:shimmer/shimmer.dart';
import '../../core/motion/ui_moments_physics.dart';
import '../../core/theme/apple_tokens.dart';
import 'kinetic_icons.dart';

export 'kinetic_icons.dart';

/// حزمة مكونات UI Moments التفاعلية لـ Flutter (مطابقة لمكونات الويب ui-moments.tsx):
/// تجمع بين فيزياء UI Moments ومهارة /appledesign1 (استجابة فورية لحظة اللمس،
/// قابلية المقاطعة، إسقاط الزخم، ومقاومة الحواف المطاطية، ودعم RTL والوضع الداكن وتقليل الحركة).

// ============================================================================
// 1) StretchSwitch — مفتاح تبديل بفيزياء التمدد المطاطي وحفظ المساحة
// ============================================================================
class StretchSwitch extends StatefulWidget {
  const StretchSwitch({
    super.key,
    required this.value,
    required this.onChanged,
    this.enabled = true,
  });

  final bool value;
  final ValueChanged<bool> onChanged;
  final bool enabled;

  @override
  State<StretchSwitch> createState() => _StretchSwitchState();
}

class _StretchSwitchState extends State<StretchSwitch> {
  bool _pressed = false;
  bool _stretching = false;

  void _toggle() {
    if (!widget.enabled) return;
    HapticMoments.tick();
    if (!MediaQuery.disableAnimationsOf(context)) {
      setState(() => _stretching = true);
      Future<void>.delayed(const Duration(milliseconds: 170), () {
        if (mounted) setState(() => _stretching = false);
      });
    }
    widget.onChanged(!widget.value);
  }

  @override
  Widget build(BuildContext context) {
    final reduce = MediaQuery.disableAnimationsOf(context);
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final strain = reduce
        ? 0.0
        : _stretching
            ? 0.22
            : _pressed
                ? 0.12
                : 0.0;
    final sq = squash(strain);

    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTapDown: (_) => widget.enabled ? setState(() => _pressed = true) : null,
      onTapUp: (_) => setState(() => _pressed = false),
      onTapCancel: () => setState(() => _pressed = false),
      onTap: _toggle,
      child: Semantics(
        toggled: widget.value,
        button: true,
        enabled: widget.enabled,
        onTap: widget.enabled ? _toggle : null,
        // مقاس بصري 28px، وهدف اللمس 44px كحد أدنى (Apple HIG / Material)
        child: SizedBox(
          height: 44,
          child: Center(
            child: AnimatedContainer(
          duration: reduce ? Duration.zero : const Duration(milliseconds: 200),
          width: 48,
          height: 28,
          padding: const EdgeInsets.all(2.5),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(99),
            color: widget.value
                ? (isDark ? AppleTokens.darkAccent : AppleTokens.lightAccent)
                : (isDark ? const Color(0xFF48484A) : const Color(0xFFD1D1D6)),
          ),
          child: AnimatedAlign(
            duration: reduce ? Duration.zero : const Duration(milliseconds: 280),
            curve: AppleSprings.momentumCurve,
            alignment: widget.value
                ? AlignmentDirectional.centerEnd
                : AlignmentDirectional.centerStart,
            child: AnimatedScale(
              duration: reduce ? Duration.zero : const Duration(milliseconds: 140),
              scale: 1.0,
              child: Transform.scale(
                scaleX: sq.sx,
                scaleY: sq.sy,
                child: Container(
                  width: 23,
                  height: 23,
                  decoration: const BoxDecoration(
                    color: Colors.white,
                    shape: BoxShape.circle,
                    boxShadow: [
                      BoxShadow(color: Color(0x26000000), blurRadius: 4, offset: Offset(0, 1)),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
          ),
        ),

    );
  }
}

// ============================================================================
// 2) LiquidSegmented — منتقي مقاطع بمؤشر كبسولة زجاجية منزلقة
// ============================================================================
class LiquidSegmentItem<T> {
  const LiquidSegmentItem({required this.value, required this.label, this.icon});

  final T value;
  final String label;
  final IconData? icon;
}

class LiquidSegmented<T> extends StatelessWidget {
  const LiquidSegmented({
    super.key,
    required this.value,
    required this.items,
    required this.onChanged,
  });

  final T value;
  final List<LiquidSegmentItem<T>> items;
  final ValueChanged<T> onChanged;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final reduce = MediaQuery.disableAnimationsOf(context);
    final selectedIdx = items.indexWhere((e) => e.value == value).clamp(0, items.length - 1);

    return Container(
      height: 40,
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: isDark ? const Color(0xFF2C2C2E) : const Color(0xFFE5E5EA),
        borderRadius: BorderRadius.circular(99),
      ),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final itemWidth = items.isEmpty ? 0.0 : constraints.maxWidth / items.length;
          final isRtl = Directionality.of(context) == TextDirection.rtl;
          final offsetLeft = isRtl
              ? constraints.maxWidth - itemWidth * (selectedIdx + 1)
              : itemWidth * selectedIdx;

          return Stack(
            children: [
              AnimatedPositioned(
                duration: reduce ? Duration.zero : const Duration(milliseconds: 280),
                curve: AppleSprings.criticalCurve,
                left: offsetLeft,
                top: 0,
                bottom: 0,
                width: itemWidth,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: isDark ? const Color(0xFF48484A) : Colors.white,
                    borderRadius: BorderRadius.circular(99),
                    boxShadow: const [
                      BoxShadow(color: Color(0x14000000), blurRadius: 4, offset: Offset(0, 1)),
                    ],
                  ),
                ),
              ),
              Row(
                children: items.map((item) {
                  final active = item.value == value;
                  final fg = active
                      ? (isDark ? Colors.white : AppleTokens.lightText)
                      : AppleTokens.lightTextMuted;
                  return Expanded(
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: () {
                        if (item.value != value) {
                          HapticMoments.tick();
                          onChanged(item.value);
                        }
                      },
                      child: Center(
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            if (item.icon != null) ...[
                              Icon(item.icon, size: 15, color: fg),
                              const SizedBox(width: 5),
                            ],
                            Flexible(
                              child: Text(
                                item.label,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w800,
                                  color: fg,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  );
                }).toList(),
              ),
            ],
          );
        },
      ),
    );
  }
}

// ============================================================================
// 3) RollingNumberText & OdometerStepper — عدّاد أودوميتر ميكانيكي
// ============================================================================
class RollingNumberText extends StatelessWidget {
  const RollingNumberText({
    super.key,
    required this.value,
    this.suffix = '',
    this.style,
  });

  final num value;
  final String suffix;
  final TextStyle? style;

  @override
  Widget build(BuildContext context) {
    final reduce = MediaQuery.disableAnimationsOf(context);
    final text = value == value.roundToDouble()
        ? '${value.toInt()}$suffix'
        : '${value.toStringAsFixed(2)}$suffix';

    if (reduce) {
      return Text(text, style: style);
    }

    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 240),
      switchInCurve: AppleSprings.criticalCurve,
      transitionBuilder: (child, anim) {
        return FadeTransition(
          opacity: anim,
          child: SlideTransition(
            position: Tween<Offset>(
              begin: const Offset(0, 0.35),
              end: Offset.zero,
            ).animate(anim),
            child: child,
          ),
        );
      },
      child: Text(
        text,
        key: ValueKey<String>(text),
        style: style,
      ),
    );
  }
}

class OdometerStepper extends StatefulWidget {
  const OdometerStepper({
    super.key,
    required this.value,
    required this.onChanged,
    this.min = 0,
    this.max = 10,
    this.decreaseLabel,
    this.increaseLabel,
  });

  final int value;
  final ValueChanged<int> onChanged;
  final int min;
  final int max;

  /// وصف لقارئ الشاشة؛ الافتراضي هو رمز الزر نفسه
  final String? decreaseLabel;
  final String? increaseLabel;

  @override
  State<OdometerStepper> createState() => _OdometerStepperState();
}

class _OdometerStepperState extends State<OdometerStepper> {
  double _nudgeX = 0;
  int _dir = 1;

  void _step(int delta) {
    final next = widget.value + delta;
    if (next < widget.min || next > widget.max) {
      HapticMoments.boundary();
      if (!MediaQuery.disableAnimationsOf(context)) {
        setState(() => _nudgeX = delta * 5.0);
        Future<void>.delayed(const Duration(milliseconds: 140), () {
          if (mounted) setState(() => _nudgeX = 0);
        });
      }
      return;
    }
    HapticMoments.tick();
    setState(() => _dir = delta);
    widget.onChanged(next);
  }

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final reduce = MediaQuery.disableAnimationsOf(context);

    return AnimatedContainer(
      duration: reduce ? Duration.zero : const Duration(milliseconds: 160),
      curve: AppleSprings.tautCurve,
      transform: Matrix4.translationValues(_nudgeX, 0, 0),
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: isDark ? AppleTokens.darkSurface : Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: isDark ? AppleTokens.darkBorder : AppleTokens.lightBorder),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          _StepBtn(
            symbol: '−',
            semanticLabel: widget.decreaseLabel,
            filled: false,
            disabled: widget.value <= widget.min,
            onTap: () => _step(-1),
          ),
          SizedBox(
            width: 30,
            height: 28,
            child: Center(
              child: AnimatedSwitcher(
                duration: reduce ? Duration.zero : const Duration(milliseconds: 220),
                transitionBuilder: (child, anim) {
                  return FadeTransition(
                    opacity: anim,
                    child: SlideTransition(
                      position: Tween<Offset>(
                        begin: Offset(0, _dir * 0.45),
                        end: Offset.zero,
                      ).animate(anim),
                      child: child,
                    ),
                  );
                },
                child: Text(
                  '${widget.value}',
                  key: ValueKey<int>(widget.value),
                  style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 14),
                ),
              ),
            ),
          ),
          _StepBtn(
            symbol: '+',
            semanticLabel: widget.increaseLabel,
            filled: true,
            disabled: widget.value >= widget.max,
            onTap: () => _step(1),
          ),
        ],
      ),
    );
  }
}

class _StepBtn extends StatelessWidget {
  const _StepBtn({
    required this.symbol,
    required this.filled,
    required this.disabled,
    required this.onTap,
    this.semanticLabel,
  });

  final String symbol;
  final bool filled;
  final bool disabled;
  final VoidCallback onTap;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final accent = Theme.of(context).colorScheme.primary;
    return Semantics(
      button: true,
      enabled: !disabled,
      label: semanticLabel ?? symbol,
      onTap: disabled ? null : onTap,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: disabled ? null : onTap,
        // الشكل 32px، وهدف اللمس 44px
        child: SizedBox(
          width: 44,
          height: 44,
          child: Center(
            child: Opacity(
              opacity: disabled ? 0.4 : 1.0,
              child: Container(
                width: 32,
                height: 32,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: filled ? accent.withValues(alpha: 0.14) : Colors.transparent,
                  borderRadius: BorderRadius.circular(11),
                ),
                child: Text(
                  symbol,
                  style: TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w900,
                    color: filled ? accent : null,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// ============================================================================
// 4) MorphActionPill — زر إجراء يتحوّل بسلاسة (Idle → Busy Ring → Check)
// ============================================================================
class MorphActionPill extends StatefulWidget {
  const MorphActionPill({
    super.key,
    required this.label,
    required this.onPressed,
    this.leadingIcon,
    this.busy = false,
    this.done = false,
    this.doneLabel,
    this.enabled = true,
  });

  final String label;
  final VoidCallback? onPressed;
  final IconData? leadingIcon;
  final bool busy;
  final bool done;
  final String? doneLabel;
  final bool enabled;

  @override
  State<MorphActionPill> createState() => _MorphActionPillState();
}

class _MorphActionPillState extends State<MorphActionPill> {
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    final reduce = MediaQuery.disableAnimationsOf(context);
    final canTap = widget.enabled && !widget.busy && widget.onPressed != null;
    final bgColor = widget.done
        ? AppleTokens.success
        : canTap
            ? AppleTokens.lightAccent
            : const Color(0xFFB8B8BD);

    return GestureDetector(
      onTapDown: (_) => canTap ? setState(() => _pressed = true) : null,
      onTapUp: (_) => setState(() => _pressed = false),
      onTapCancel: () => setState(() => _pressed = false),
      onTap: canTap
          ? () {
              HapticMoments.tick();
              widget.onPressed?.call();
            }
          : null,
      child: AnimatedScale(
        scale: (_pressed && !reduce) ? 0.97 : 1.0,
        duration: reduce ? Duration.zero : const Duration(milliseconds: 110),
        curve: Curves.easeOut,
        child: AnimatedContainer(
          duration: reduce ? Duration.zero : const Duration(milliseconds: 240),
          curve: AppleSprings.criticalCurve,
          height: 50,
          padding: const EdgeInsets.symmetric(horizontal: 20),
          decoration: BoxDecoration(
            color: bgColor,
            borderRadius: BorderRadius.circular(18),
            boxShadow: canTap ? AppleTokens.shadowApple(false) : null,
          ),
          child: Center(
            child: AnimatedSwitcher(
              duration: reduce ? Duration.zero : const Duration(milliseconds: 200),
              child: widget.busy
                  ? const SizedBox(
                      key: ValueKey('busy'),
                      width: 22,
                      height: 22,
                      child: CircularProgressIndicator(
                        strokeWidth: 2.5,
                        valueColor: AlwaysStoppedAnimation<Color>(Colors.white),
                      ),
                    )
                  : Row(
                      key: ValueKey(widget.done ? 'done' : 'idle'),
                      mainAxisSize: MainAxisSize.min,
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        if (widget.done) ...[
                          const AnimatedStrokeCheck(
                            style: CheckStyle.stroke,
                            size: 18,
                            color: Colors.white,
                          ),
                          const SizedBox(width: 7),
                        ] else if (widget.leadingIcon != null) ...[
                          Icon(widget.leadingIcon, size: 19, color: Colors.white),
                          const SizedBox(width: 8),
                        ],
                        Flexible(
                          child: Text(
                            widget.done ? (widget.doneLabel ?? widget.label) : widget.label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              color: Colors.white,
                              fontWeight: FontWeight.w800,
                              fontSize: 15,
                            ),
                          ),
                        ),
                      ],
                    ),
            ),
          ),
        ),
      ),
    );
  }
}

// ============================================================================
// 5) SwipeConfirmTrack — مسار السحب الفيزيائي للتأكيد (1:1 + Momentum + RTL)
// ============================================================================
class SwipeConfirmTrack extends StatefulWidget {
  const SwipeConfirmTrack({
    super.key,
    required this.label,
    required this.onConfirm,
    this.busy = false,
    this.busyLabel,
  });

  final String label;
  final VoidCallback onConfirm;
  final bool busy;
  final String? busyLabel;

  @override
  State<SwipeConfirmTrack> createState() => _SwipeConfirmTrackState();
}

class _SwipeConfirmTrackState extends State<SwipeConfirmTrack>
    with SingleTickerProviderStateMixin {
  final MomentSpring _spring = MomentSpring(0, material: MomentMaterial.rubber);
  Ticker? _ticker;
  Duration? _lastElapsed;
  double _maxTravel = 1;
  bool _commitPending = false;

  @override
  void initState() {
    super.initState();
    _ticker = createTicker(_onTick);
  }

  void _onTick(Duration elapsed) {
    final prev = _lastElapsed;
    _lastElapsed = elapsed;
    if (prev == null) return;
    final dt = (elapsed - prev).inMicroseconds / 1e6;
    final moving = _spring.step(dt);
    setState(() {});
    if (!moving) {
      _ticker?.stop();
      _lastElapsed = null;
      if (_commitPending) {
        _commitPending = false;
        widget.onConfirm();
      }
    }
  }

  void _animateSpringTo(double target, double velocity, {bool commit = false}) {
    if (MediaQuery.disableAnimationsOf(context)) {
      setState(() => _spring.snap(target));
      if (commit) widget.onConfirm();
      return;
    }
    _commitPending = commit;
    _spring.target = target;
    _spring.v = velocity;
    _lastElapsed = null;
    if (!(_ticker?.isActive ?? false)) {
      _ticker?.start();
    }
  }

  @override
  void didUpdateWidget(covariant SwipeConfirmTrack oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.busy && !widget.busy) {
      _spring.snap(0);
    }
  }

  @override
  void dispose() {
    _ticker?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final isRtl = Directionality.of(context) == TextDirection.rtl;
    final isDark = Theme.of(context).brightness == Brightness.dark;

    return LayoutBuilder(
      builder: (context, constraints) {
        const thumbSize = 48.0;
        const pad = 4.0;
        _maxTravel = (constraints.maxWidth - thumbSize - pad * 2).clamp(1.0, 2000.0);
        final progress = (_spring.x / _maxTravel).clamp(0.0, 1.0);

        return Container(
          height: 56,
          padding: const EdgeInsets.all(pad),
          decoration: BoxDecoration(
            color: isDark ? const Color(0xFF2C2C2E) : Colors.white,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(
              color: AppleTokens.lightAccent.withValues(alpha: 0.25),
            ),
            boxShadow: AppleTokens.shadowApple(isDark),
          ),
          child: Stack(
            alignment: Alignment.center,
            children: [
              Positioned.fill(
                child: FractionallySizedBox(
                  alignment: isRtl ? Alignment.centerRight : Alignment.centerLeft,
                  widthFactor: (0.14 + progress * 0.86).clamp(0.0, 1.0),
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(18),
                      color: AppleTokens.lightAccent.withValues(alpha: 0.14 + progress * 0.28),
                    ),
                  ),
                ),
              ),
              Opacity(
                opacity: (1.0 - progress * 1.35).clamp(0.0, 1.0),
                child: Padding(
                  padding: const EdgeInsetsDirectional.only(start: 52, end: 12),
                  child: Text(
                    widget.busy ? (widget.busyLabel ?? widget.label) : widget.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 14,
                      color: isDark ? AppleTokens.darkAccentStrong : AppleTokens.lightAccentStrong,
                    ),
                  ),
                ),
              ),
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: Transform.translate(
                  offset: Offset(isRtl ? -_spring.x : _spring.x, 0),
                  child: GestureDetector(
                    onTap: widget.busy
                        ? null
                        : () {
                            HapticMoments.commit();
                            widget.onConfirm();
                          },
                    onHorizontalDragStart: widget.busy
                        ? null
                        : (_) {
                            _ticker?.stop();
                            _lastElapsed = null;
                          },
                    onHorizontalDragUpdate: widget.busy
                        ? null
                        : (details) {
                            final delta = isRtl ? -details.delta.dx : details.delta.dx;
                            final raw = _spring.x + delta;
                            double bounded = raw;
                            if (raw < 0) {
                              bounded = rubberBand(raw, 48, constant: 0.45);
                            } else if (raw > _maxTravel) {
                              bounded = _maxTravel + rubberBand(raw - _maxTravel, 48, constant: 0.45);
                            }
                            setState(() => _spring.snap(bounded));
                          },
                    onHorizontalDragEnd: widget.busy
                        ? null
                        : (details) {
                            final vx = details.velocity.pixelsPerSecond.dx;
                            final forwardVel = isRtl ? -vx : vx;
                            final projected =
                                _spring.x + projectMomentum(forwardVel, decelerationRate: 0.992);
                            final shouldCommit = _spring.x >= _maxTravel * 0.72 ||
                                (projected >= _maxTravel * 0.85 && forwardVel > 280);
                            if (shouldCommit) {
                              HapticMoments.commit();
                              _animateSpringTo(_maxTravel, forwardVel, commit: true);
                            } else {
                              _animateSpringTo(0, forwardVel);
                            }
                          },
                    child: Container(
                      width: thumbSize,
                      height: thumbSize,
                      decoration: BoxDecoration(
                        color: AppleTokens.lightAccent,
                        borderRadius: BorderRadius.circular(18),
                      ),
                      child: Center(
                        child: widget.busy
                            ? const SizedBox(
                                width: 20,
                                height: 20,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2.3,
                                  valueColor: AlwaysStoppedAnimation<Color>(Colors.white),
                                ),
                              )
                            : Icon(
                                isRtl ? Icons.arrow_back_rounded : Icons.arrow_forward_rounded,
                                color: Colors.white,
                                size: 22,
                              ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

// ============================================================================
// 6) PebbleRating — تقييم نجوم بلمسة فيزيائية مرنة (UI Moments)
// ============================================================================
class PebbleRating extends StatelessWidget {
  const PebbleRating({
    super.key,
    required this.value,
    required this.onChanged,
    this.semanticLabel,
  });

  final int value;
  final ValueChanged<int> onChanged;

  /// وصف اختياري لقارئ الشاشة، مثل «تقييم»
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final reduce = MediaQuery.disableAnimationsOf(context);
    final isDark = Theme.of(context).brightness == Brightness.dark;

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: List.generate(5, (index) {
        final star = index + 1;
        final lit = star <= value;
        return Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4),
          child: Semantics(
            button: true,
            selected: lit,
            label: semanticLabel == null ? '$star / 5' : '$semanticLabel $star / 5',
            onTap: () => onChanged(star),
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () {
                HapticMoments.tick();
                onChanged(star);
              },
              child: AnimatedScale(
                scale: (lit && !reduce) ? 1.08 : 1.0,
                duration: reduce
                    ? Duration.zero
                    : Duration(milliseconds: 240 + index * 25),
                curve: AppleSprings.tautCurve,
                child: AnimatedContainer(
                  duration: reduce ? Duration.zero : const Duration(milliseconds: 160),
                  width: 44,
                  height: 44,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: lit
                        ? const Color(0xFFFFFBEB)
                        : (isDark ? const Color(0xFF3A3A3C) : const Color(0xFFF5F5F7)),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(
                      color: lit ? const Color(0xFFFCD34D) : const Color(0x22000000),
                    ),
                  ),
                  child: Icon(
                    Icons.star_rounded,
                    size: 26,
                    color: lit ? const Color(0xFFF59E0B) : const Color(0xFFAEAEB2),
                  ),
                ),
              ),
            ),
          ),
        );      }),
    );
  }
}

// ============================================================================
// 7) StepTrackWidget — مسار خطوات حي لحالة الطلب
// ============================================================================
class StepTrackWidget extends StatelessWidget {
  const StepTrackWidget({
    super.key,
    required this.activeStep,
    required this.labels,
  });

  final int activeStep;
  final List<String> labels;

  @override
  Widget build(BuildContext context) {
    final accent = Theme.of(context).colorScheme.primary;
    return Row(
      children: List.generate(labels.length * 2 - 1, (i) {
        if (i.isOdd) {
          final stepIdx = i ~/ 2;
          final filled = activeStep > stepIdx;
          return Expanded(
            child: Container(
              height: 3.5,
              margin: const EdgeInsets.only(bottom: 18, left: 6, right: 6),
              decoration: BoxDecoration(
                color: filled ? accent : const Color(0xFFD1D1D6),
                borderRadius: BorderRadius.circular(99),
              ),
            ),
          );
        }
        final idx = i ~/ 2;
        final done = idx <= activeStep;
        return Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            AnimatedContainer(
              duration: const Duration(milliseconds: 220),
              width: 30,
              height: 30,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: done ? accent : const Color(0xFFD1D1D6),
                shape: BoxShape.circle,
              ),
              child: idx < activeStep
                  ? const AnimatedStrokeCheck(
                      style: CheckStyle.stroke,
                      size: 15,
                      color: Colors.white,
                    )
                  : Text(
                      '${idx + 1}',
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.w900,
                        fontSize: 12,
                      ),
                    ),
            ),
            const SizedBox(height: 5),
            Text(
              labels[idx],
              style: TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.w800,
                color: done ? accent : AppleTokens.lightTextMuted,
              ),
            ),
          ],
        );
      }),
    );
  }
}

/// هيكل تحميل موحّد (Skeleton) بدل الدوران في مساحات المحتوى.
/// يستخدم Shimmer نفسه المستخدم في منيو الزبون، ويحترم الوضع الداكن وتقليل الحركة.
class QmSkeleton extends StatelessWidget {
  const QmSkeleton({super.key, this.width, this.height = 12, this.radius = 8});

  final double? width;
  final double height;
  final double radius;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final reduce = MediaQuery.disableAnimationsOf(context);
    final base = isDark ? const Color(0xFF2C2C2E) : const Color(0xFFE9E9EE);
    final highlight = isDark ? const Color(0xFF3A3A3C) : const Color(0xFFF7F7FA);
    final box = Container(
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: base,
        borderRadius: BorderRadius.circular(radius),
      ),
    );
    if (reduce) return box;
    return Shimmer.fromColors(baseColor: base, highlightColor: highlight, child: box);
  }
}

/// هيكل قائمة موحّد لشاشات المحتوى (بطاقات متكررة).
class QmSkeletonList extends StatelessWidget {
  const QmSkeletonList({
    super.key,
    this.count = 3,
    this.itemHeight = 84,
    this.padding = const EdgeInsets.all(16),
  });

  final int count;
  final double itemHeight;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        for (var i = 0; i < count; i++)
          Padding(
            padding: padding.copyWith(top: i == 0 ? padding.top : 0),
            child: QmSkeleton(height: itemHeight, width: double.infinity, radius: 16),
          ),
      ],
    );
  }
}

/// حالة فارغة/خطأ مشتركة: أيقونة + عنوان + وصف + زر إجراء اختياري.
/// تُستخدم في المنيو، السلة، ونداء الويتر حتى تتكلم الشاشات بنفس اللغة.
class QmEmptyState extends StatelessWidget {
  const QmEmptyState({
    super.key,
    required this.icon,
    required this.title,
    this.description,
    this.actionLabel,
    this.onAction,
  });

  final IconData icon;
  final String title;
  final String? description;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Semantics(
      liveRegion: true,
      container: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 32),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 44, color: cs.onSurfaceVariant),
            const SizedBox(height: 12),
            Text(
              title,
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w900),
            ),
            if (description != null) ...[
              const SizedBox(height: 6),
              Text(
                description!,
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12, height: 1.6, color: cs.onSurfaceVariant),
              ),
            ],
            if (onAction != null && actionLabel != null) ...[
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: onAction,
                icon: const Icon(Icons.refresh_rounded, size: 18),
                label: Text(actionLabel!),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
