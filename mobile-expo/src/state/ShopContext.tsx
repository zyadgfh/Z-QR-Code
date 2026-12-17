import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useApi } from '../api/ApiProvider';
import {
  activeMemberships,
  membershipFor,
  needsShopPicker,
  resolveShopChoice,
  type ShopMembership,
} from '../api/shopChoice';

/**
 * اختيار المحل في تطبيق التاجر (عزل المستأجرين).
 *
 * الخادم بيحسم المحل من هيدر `x-shop-id`، وبيرفض الطلب الغامض بـ400 SHOP_REQUIRED
 * لو الحساب عنده أكتر من عضويات نشطة. هنا النصف الخاص بالعميل: نقرا العضويات،
 * نثبت المحل (المحفوظ، أو الوحيد)، ونسأل المستخدم صراحةً لو عنده أكتر من محل.
 *
 * صاحب محل واحد: مفيش هيدر ومفيش اختيار ومفيش سؤال.
 */

type ShopState = {
  loading: boolean;
  memberships: ShopMembership[];
  shopId: string | null;
  current: ShopMembership | undefined;
  /** مطلوب اختيار صريح قبل أي شغل على المحل */
  needsPicker: boolean;
  refresh: () => Promise<void>;
  choose: (shopId: string) => Promise<void>;
};

const ShopContext = createContext<ShopState | null>(null);

export function ShopProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const api = useApi();
  const [memberships, setMemberships] = useState<ShopMembership[]>([]);
  const [shopId, setShopId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      // شاشة الدخول: مفيش جلسة، فما نلمسش اختيار الجهاز المحفوظ
      if (!(await api.signedIn())) return;
      const read = await api.fetchMemberships();
      if (read === null) return; // مقدرناش نقرا: نسيب الاختيار الحالي زي ما هو
      const list = activeMemberships(read);
      const chosen = resolveShopChoice(list, await api.readShopId());
      await api.setShopId(chosen);
      setMemberships(list);
      setShopId(chosen);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const choose = useCallback(
    async (id: string): Promise<void> => {
      await api.setShopId(id);
      setShopId(id);
    },
    [api],
  );

  const value = useMemo<ShopState>(
    () => ({
      loading,
      memberships,
      shopId,
      current: membershipFor(memberships, shopId),
      needsPicker: needsShopPicker(memberships, shopId),
      refresh,
      choose,
    }),
    [loading, memberships, shopId, refresh, choose],
  );

  return <ShopContext.Provider value={value}>{children}</ShopContext.Provider>;
}

export function useShops(): ShopState {
  const ctx = useContext(ShopContext);
  if (!ctx) throw new Error('useShops must be used inside ShopProvider');
  return ctx;
}
