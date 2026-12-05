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

class SignupRequestModel {
  const SignupRequestModel({
    required this.id,
    required this.shopName,
    required this.suggestedSlug,
    required this.usernameNormalized,
    required this.identifierKind,
    required this.status,
    required this.createdAtMs,
    this.createdSlug,
    this.rejectionReason,
  });

  factory SignupRequestModel.fromJson(Map<String, dynamic> json) => SignupRequestModel(
        id: '${json['id'] ?? ''}',
        shopName: '${json['shop_name'] ?? ''}',
        suggestedSlug: '${json['suggested_slug'] ?? ''}',
        usernameNormalized: '${json['username_normalized'] ?? ''}',
        identifierKind: '${json['identifier_kind'] ?? 'email'}',
        status: '${json['status'] ?? 'pending'}',
        createdAtMs: (json['created_at'] as num?)?.toInt() ?? 0,
        createdSlug: json['created_slug'] as String?,
        rejectionReason: json['rejection_reason'] as String?,
      );

  final String id;
  final String shopName;
  final String suggestedSlug;
  final String usernameNormalized;
  final String identifierKind;
  final String status;
  final int createdAtMs;
  final String? createdSlug;
  final String? rejectionReason;
}

class PlatformNotificationModel {
  const PlatformNotificationModel({
    required this.id,
    required this.type,
    required this.title,
    required this.body,
    required this.createdAtMs,
    this.readAtMs,
  });

  factory PlatformNotificationModel.fromJson(Map<String, dynamic> json) => PlatformNotificationModel(
        id: '${json['id'] ?? ''}',
        type: '${json['type'] ?? 'info'}',
        title: '${json['title'] ?? ''}',
        body: '${json['body'] ?? ''}',
        createdAtMs: (json['created_at'] as num?)?.toInt() ?? 0,
        readAtMs: (json['read_at'] as num?)?.toInt(),
      );

  final String id;
  final String type;
  final String title;
  final String body;
  final int createdAtMs;
  final int? readAtMs;

  bool get isUnread => readAtMs == null || readAtMs == 0;
}
