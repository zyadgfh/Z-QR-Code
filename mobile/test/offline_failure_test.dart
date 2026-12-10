import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:z_qr_code_mobile/core/api/api_client.dart';
import 'package:z_qr_code_mobile/core/models/models.dart';

void main() {
  // عميل يفشل دائمًا: يحاكي انقطاع الشبكة أو خادمًا لا يستجيب.
  ZQrApiClient offlineClient() => ZQrApiClient(
        baseUrl: 'https://example.invalid',
        httpClient: MockClient((_) async => throw const SocketExceptionStub()),
      );

  test('fetchPublicMenu throws instead of returning a fake demo menu', () async {
    final api = offlineClient();
    await expectLater(
      api.fetchPublicMenu('real-shop'),
      throwsA(isA<ApiOfflineException>()),
    );
  });

  test('submitPublicOrder throws instead of inventing a pending ticket', () async {
    final api = offlineClient();
    final lines = [
      CartLineModel(
        key: 'item-1',
        item: const MenuItemModel(
          id: 'item-1',
          categoryId: 'cat-1',
          name: 'قهوة',
          nameEn: 'Coffee',
          price: 40,
        ),
        options: const [],
        qty: 1,
      ),
    ];
    await expectLater(
      api.submitPublicOrder(
        slug: 'real-shop',
        tableNumber: 5,
        service: null,
        lines: lines,
      ),
      throwsA(isA<ApiOfflineException>()),
    );
  });

  test('demo shop keeps the offline showcase working', () async {
    final api = offlineClient();
    final menu = await api.fetchPublicMenu(ZQrApiClient.demoShopSlug);
    expect(menu.shopName.trim().isNotEmpty, isTrue);
  });
}

/// استثناء بسيط لتحفيز مسار الفشل في MockClient.
class SocketExceptionStub implements Exception {
  const SocketExceptionStub();
  @override
  String toString() => 'SocketException: offline';
}
