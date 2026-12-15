import { parseQrUrl } from '../linking';

describe('parseQrUrl', () => {
  it('reads the /slug/t/table shape', () => {
    expect(parseQrUrl('https://z-qr-menu.vercel.app/nile-cafe/t/7')).toEqual({
      slug: 'nile-cafe',
      table: 7,
    });
  });

  it('reads the /slug/o/order shape without inventing a table', () => {
    expect(parseQrUrl('https://z-qr-menu.vercel.app/nile-cafe/o/ord_123')).toEqual({
      slug: 'nile-cafe',
      table: null,
    });
  });

  it('reads a t query parameter', () => {
    expect(parseQrUrl('https://z-qr-menu.vercel.app/nile-cafe?t=3')).toEqual({
      slug: 'nile-cafe',
      table: 3,
    });
  });

  it('accepts a custom scheme URL', () => {
    expect(parseQrUrl('zqrmenu://nile-cafe/t/12')).toEqual({ slug: 'nile-cafe', table: 12 });
  });

  it('rejects reserved first segments and empty input', () => {
    expect(parseQrUrl('https://z-qr-menu.vercel.app/api/public/shops/x/menu')).toBeNull();
    expect(parseQrUrl('https://z-qr-menu.vercel.app/dash/orders')).toBeNull();
    expect(parseQrUrl('https://z-qr-menu.vercel.app/admin/shops')).toBeNull();
    expect(parseQrUrl('')).toBeNull();
    expect(parseQrUrl('https://z-qr-menu.vercel.app')).toBeNull();
  });

  it('returns a null table when the table segment is not a number', () => {
    expect(parseQrUrl('https://z-qr-menu.vercel.app/nile-cafe/t/abc')).toEqual({
      slug: 'nile-cafe',
      table: null,
    });
  });
});
