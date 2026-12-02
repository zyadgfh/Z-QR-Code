class PaymentRequestModel {
  const PaymentRequestModel({
    required this.id,
    required this.shopId,
    required this.status,
    required this.amount,
    required this.currency,
    required this.proofFilename,
    required this.proofMime,
    required this.createdAtMs,
    this.rejectionReason,
  });

  factory PaymentRequestModel.fromJson(Map<String, dynamic> json) => PaymentRequestModel(
        id: '${json['id'] ?? ''}',
        shopId: '${json['shop_id'] ?? ''}',
        status: '${json['status'] ?? 'pending'}',
        amount: (json['amount'] as num?)?.toDouble() ?? 399,
        currency: '${json['currency'] ?? 'EGP'}',
        proofFilename: '${json['proof_filename'] ?? 'proof'}',
        proofMime: '${json['proof_mime'] ?? 'application/octet-stream'}',
        createdAtMs: (json['created_at'] as num?)?.toInt() ?? 0,
        rejectionReason: json['rejection_reason'] as String?,
      );

  final String id;
  final String shopId;
  final String status;
  final double amount;
  final String currency;
  final String proofFilename;
  final String proofMime;
  final int createdAtMs;
  final String? rejectionReason;
}

class PlatformNotificationModel {
  const PlatformNotificationModel({required this.id, required this.title, required this.body, required this.createdAtMs});

  factory PlatformNotificationModel.fromJson(Map<String, dynamic> json) => PlatformNotificationModel(
        id: '${json['id'] ?? ''}',
        title: '${json['title'] ?? ''}',
        body: '${json['body'] ?? ''}',
        createdAtMs: (json['created_at'] as num?)?.toInt() ?? 0,
      );

  final String id;
  final String title;
  final String body;
  final int createdAtMs;
}
