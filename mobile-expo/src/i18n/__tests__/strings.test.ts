import { money, strings, westernDigits } from '../strings';

describe('money formatter', () => {
  it('uses Arabic suffixes in Arabic and English codes in English', () => {
    expect(money('ar', 20, 'EGP')).toBe('20 ج.م');
    expect(money('en', 20, 'EGP')).toBe('20 EGP');
    expect(money('ar', 399, 'SAR')).toBe('399 ر.س');
    expect(money('en', 399, 'SAR')).toBe('399 SAR');
    expect(money('ar', 10, 'AED')).toBe('10 د.إ');
    expect(money('en', 10, 'AED')).toBe('10 AED');
  });

  it('drops decimals for whole amounts and keeps them otherwise', () => {
    expect(money('en', 20, 'EGP')).toBe('20 EGP');
    expect(money('en', 20.0, 'EGP')).toBe('20 EGP');
    expect(money('en', 20.5, 'EGP')).toBe('20.50 EGP');
  });

  it('falls back to a plain suffix for an unknown currency', () => {
    expect(money('en', 12, 'USD')).toBe('12 USD');
  });

  it('is exposed on the string table with the same behaviour', () => {
    const s = strings('ar');
    expect(s.money(85)).toBe('85 ج.م');
    expect(strings('en').money(85)).toBe('85 EGP');
  });
});

describe('string table', () => {
  it('has Arabic as a full language, not a fallback', () => {
    const ar = strings('ar');
    const en = strings('en');
    expect(ar.isAr).toBe(true);
    expect(en.isAr).toBe(false);
    expect(ar.retry).not.toBe(en.retry);
    expect(ar.openNow).not.toBe(en.openNow);
    expect(ar.orderSteps).toHaveLength(3);
    expect(en.orderSteps).toEqual(['Sent', 'Preparing', 'Serving']);
  });

  it('interpolates counts and minutes in both languages', () => {
    expect(strings('ar').prepTime(12)).toContain('12');
    expect(strings('en').itemsCount(4)).toBe('4 items');
    expect(strings('en').acceptedEta(9)).toContain('9');
  });
});

describe('westernDigits', () => {
  it('keeps numbers Western in Arabic text', () => {
    expect(westernDigits('١٢٣')).toBe('123');
    expect(westernDigits('abc')).toBe('abc');
  });
});
