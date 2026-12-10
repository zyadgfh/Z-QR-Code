import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import '../../core/i18n/strings.dart';
import '../../core/theme/apple_tokens.dart';

/// شيت مسح رمز QR للطاولة عبر الكاميرا (صلاحية اختيارية تمامًا وتُطلب فقط عند فتح الماسح)
class QrScannerSheet extends StatefulWidget {
  const QrScannerSheet({super.key, required this.strings});

  final AppStrings strings;

  /// استخراج (slug, tableNumber) من أي رابط QR صالح للمنصة
  static ({String slug, int? table})? parseQrUrl(String raw) {
    final uri = Uri.tryParse(raw.trim());
    if (uri == null) return null;
    final segs = uri.pathSegments.where((s) => s.isNotEmpty).toList();
    if (segs.isEmpty) return null;
    if (segs.first == 'api' || segs.first == 'dash' || segs.first == 'admin') {
      return null;
    }
    final slug = segs.first;
    int? table;
    if (segs.length >= 3 && segs[1] == 't') {
      table = int.tryParse(segs[2]);
    } else if (uri.queryParameters['t'] != null) {
      table = int.tryParse(uri.queryParameters['t']!);
    }
    return (slug: slug, table: table);
  }

  @override
  State<QrScannerSheet> createState() => _QrScannerSheetState();
}

class _QrScannerSheetState extends State<QrScannerSheet> {
  final MobileScannerController _controller = MobileScannerController(
    detectionSpeed: DetectionSpeed.noDuplicates,
  );
  bool _handled = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    return Container(
      height: MediaQuery.sizeOf(context).height * 0.72,
      decoration: BoxDecoration(
        color: Theme.of(context).scaffoldBackgroundColor,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(AppleTokens.radiusSheet)),
      ),
      padding: const EdgeInsets.all(20),
      child: Column(
        children: [
          Container(
            width: 44,
            height: 5,
            decoration: BoxDecoration(
              color: Colors.grey.withValues(alpha: 0.4),
              borderRadius: BorderRadius.circular(99),
            ),
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              const Icon(Icons.qr_code_scanner_rounded, size: 24),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  s.scanQr,
                  style: Theme.of(context).textTheme.titleMedium,
                ),
              ),
              IconButton(
                tooltip: widget.strings.close,
                onPressed: () => Navigator.of(context).pop(),
                icon: const Icon(Icons.close_rounded),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Expanded(
            child: ClipRRect(
              borderRadius: BorderRadius.circular(24),
              child: MobileScanner(
                controller: _controller,
                onDetect: (capture) {
                  if (_handled) return;
                  for (final code in capture.barcodes) {
                    final raw = code.rawValue;
                    if (raw == null) continue;
                    final parsed = QrScannerSheet.parseQrUrl(raw);
                    if (parsed != null) {
                      _handled = true;
                      Navigator.of(context).pop(parsed);
                      return;
                    }
                  }
                },
              ),
            ),
          ),
          const SizedBox(height: 12),
          Text(
            s.isAr
                ? 'وجّه الكاميرا نحو رمز QR المطبوع على طاولة المطعم'
                : 'Point your camera at the printed table QR code',
            style: const TextStyle(fontSize: 12.5, color: AppleTokens.lightTextMuted),
          ),
        ],
      ),
    );
  }
}
