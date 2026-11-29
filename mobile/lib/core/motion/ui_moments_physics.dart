import 'dart:math' as math;
import 'package:flutter/physics.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:sprung/sprung.dart';

/// محرك الفيزياء غير الخطي المستورد من UI Moments + معادلات آبل (WWDC Designing Fluid Interfaces).
///
/// يدعم:
/// - الخمس مواد الفيزيائية: mechanical · rubber · taut · viscous · fluid
/// - حل تحليلي مغلق من الدرجة الثانية مستقل تمامًا عن معدل الإطارات (60Hz / 120Hz ProMotion)
/// - معادلة آبل لإسقاط الزخم (projectMomentum) ومقاومة الحواف المطاطية (rubberBand)
/// - حفظ المساحة الدقيق عند الضغط: squash(s) = (exp(s), exp(-s))
/// - تغذية لمسية متزامنة مع اللحظة السببية (HapticMoments)

enum MomentMaterial { mechanical, rubber, taut, viscous, fluid }

class SpringParams {
  const SpringParams({required this.omega, required this.zeta});

  final double omega;
  final double zeta;
}

const Map<MomentMaterial, SpringParams> kMomentMaterials = {
  MomentMaterial.mechanical: SpringParams(omega: 38, zeta: 0.62),
  MomentMaterial.rubber: SpringParams(omega: 18, zeta: 0.34),
  MomentMaterial.taut: SpringParams(omega: 34, zeta: 0.22),
  MomentMaterial.viscous: SpringParams(omega: 14, zeta: 0.52),
  MomentMaterial.fluid: SpringParams(omega: 12, zeta: 0.38),
};

/// منحنيات وزنبركات آبل الجاهزة عبر مكتبة Sprung + SpringDescription
class AppleSprings {
  AppleSprings._();

  /// الافتراضي في آبل: تخميد حرج (damping 1.0, response 0.35s) — بلا ارتداد مشتت
  static Curve get criticalCurve => Sprung.criticallyDamped;

  /// تفاعل مسبوق بزخم إصبع (سحب/رمي) — ارتداد طفيف فيزيائي (damping ~0.82)
  static Curve get momentumCurve => Sprung(22);

  /// لحظة بهجة نادرة (نجاح الطلب، تقييم النجوم)
  static Curve get tautCurve => Sprung.underDamped;

  /// تحويل معاملات آبل (dampingRatio, responseSeconds) إلى SpringDescription في Flutter
  static SpringDescription uiSpring({
    double dampingRatio = 1.0,
    double response = 0.35,
  }) {
    final stiffness = math.pow(2 * math.pi / response, 2).toDouble();
    final damping = 4 * math.pi * dampingRatio / response;
    return SpringDescription(mass: 1.0, stiffness: stiffness, damping: damping);
  }
}

/// حفظ المساحة الدقيق (sx * sy == 1) عند ضغط وتمدد عناصر UI Moments
({double sx, double sy}) squash(double strain) {
  return (sx: math.exp(strain), sy: math.exp(-strain));
}

({double sx, double sy}) squashVolume(double strain) => squash(strain);

/// معاين تحليلي ثابت (Immutable Analytical Sampler) للاستعلام المباشر عند زمن t
class SpringSampler {
  const SpringSampler({required this.omega, required this.zeta});

  final double omega;
  final double zeta;

  ({double position, double velocity, bool settled}) sample(
    double t, {
    double x0 = 1.0,
    double v0 = 0.0,
  }) {
    if (t <= 0) {
      final done = x0.abs() <= 1e-4 && v0.abs() <= 1e-3;
      return (position: done ? 0.0 : x0, velocity: done ? 0.0 : v0, settled: done);
    }
    final s = MomentSpring(0, custom: SpringParams(omega: omega, zeta: zeta))
      ..x = x0
      ..v = v0
      ..target = 0.0;
    const stepDt = 0.016;
    var rem = t;
    while (rem > 0) {
      final dt = math.min(stepDt, rem);
      final moving = s.step(dt, epsPos: 1e-4, epsVel: 1e-3);
      rem -= dt;
      if (!moving) break;
    }
    final settled = s.x == 0.0 && s.v == 0.0;
    return (position: s.x, velocity: s.v, settled: settled);
  }
}

/// مقاومة الحواف المطاطية الرسمية من آبل (Rubber-banding — WWDC 2018)
double rubberBand(double overshoot, double dimension, {double constant = 0.55}) {
  if (dimension <= 0 || overshoot == 0) return 0;
  final sign = overshoot < 0 ? -1.0 : 1.0;
  final abs = overshoot.abs();
  return sign * ((abs * dimension * constant) / (dimension + constant * abs));
}

/// معادلة آبل الرسمية لإسقاط موضع التوقف من سرعة الإفلات (Momentum Projection)
double projectMomentum(double initialVelocityPxPerSec, {double decelerationRate = 0.998}) {
  return ((initialVelocityPxPerSec / 1000.0) * decelerationRate) / (1.0 - decelerationRate);
}

/// زنبرك تحليلي مغلق من الدرجة الثانية (Closed-Form 2nd-Order Oscillator)
class MomentSpring {
  MomentSpring(
    double initial, {
    MomentMaterial material = MomentMaterial.rubber,
    SpringParams? custom,
  })  : x = initial,
        target = initial,
        v = 0.0,
        omega = (custom ?? kMomentMaterials[material]!).omega,
        zeta = (custom ?? kMomentMaterials[material]!).zeta;

  static const SpringSampler mechanical = SpringSampler(omega: 38, zeta: 0.62);
  static const SpringSampler rubber = SpringSampler(omega: 18, zeta: 0.34);
  static const SpringSampler taut = SpringSampler(omega: 34, zeta: 0.22);
  static const SpringSampler viscous = SpringSampler(omega: 14, zeta: 0.52);
  static const SpringSampler fluid = SpringSampler(omega: 12, zeta: 0.38);

  double x;
  double v;
  double target;
  double omega;
  double zeta;

  bool step(double dt, {double epsPos = 1e-3, double epsVel = 1e-2}) {
    final safeDt = dt.clamp(0.0, 0.064);
    final u = x - target;
    if (u.abs() <= epsPos && v.abs() <= epsVel) {
      x = target;
      v = 0;
      return false;
    }

    final w = omega;
    final z = zeta;
    late final double u1;
    late final double v1;

    if (z < 1.0 - 1e-4) {
      final wd = w * math.sqrt(1.0 - z * z);
      final expTerm = math.exp(-z * w * safeDt);
      final cosTerm = math.cos(wd * safeDt);
      final sinTerm = math.sin(wd * safeDt);
      final a = u;
      final b = (v + z * w * u) / wd;
      u1 = expTerm * (a * cosTerm + b * sinTerm);
      v1 = expTerm * ((b * wd - a * z * w) * cosTerm - (a * wd + b * z * w) * sinTerm);
    } else if (z > 1.0 + 1e-4) {
      final sq = math.sqrt(z * z - 1.0);
      final r1 = -w * (z - sq);
      final r2 = -w * (z + sq);
      final c2 = (v - r1 * u) / (r2 - r1);
      final c1 = u - c2;
      final e1 = math.exp(r1 * safeDt);
      final e2 = math.exp(r2 * safeDt);
      u1 = c1 * e1 + c2 * e2;
      v1 = c1 * r1 * e1 + c2 * r2 * e2;
    } else {
      final expTerm = math.exp(-w * safeDt);
      final a = u;
      final b = v + w * u;
      u1 = expTerm * (a + b * safeDt);
      v1 = expTerm * (b - w * (a + b * safeDt));
    }

    if (u1.abs() <= epsPos && v1.abs() <= epsVel) {
      x = target;
      v = 0;
      return false;
    }

    x = target + u1;
    v = v1;
    return true;
  }

  void impulse(double dv) {
    v += dv;
  }

  void snap(double value) {
    x = value;
    target = value;
    v = 0;
  }
}

/// إشارات لمسية مضبوطة على نفس الإطار السببي (قاعدة مهارة /appledesign1)
class HapticMoments {
  HapticMoments._();

  static void tick() => HapticFeedback.selectionClick();
  static void commit() => HapticFeedback.mediumImpact();
  static void boundary() => HapticFeedback.lightImpact();
  static void error() => HapticFeedback.heavyImpact();
}
