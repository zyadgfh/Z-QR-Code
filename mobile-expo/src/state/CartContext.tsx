import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { CartLine } from '../api/types';

interface CartValue {
  lines: CartLine[];
  add: (line: CartLine) => void;
  setQty: (key: string, qty: number) => void;
  remove: (key: string) => void;
  clear: () => void;
}

const CartContext = createContext<CartValue | null>(null);

/**
 * The cart is held in memory as lines with item, chosen options and quantity,
 * exactly like `_cart` in the Flutter customer menu. It is deliberately not
 * persisted: a stale cart from a different table would be worse than an empty one.
 */
export function CartProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [lines, setLines] = useState<CartLine[]>([]);

  const add = useCallback((line: CartLine) => {
    setLines((current) => {
      const existing = current.find((l) => l.key === line.key);
      if (existing) {
        return current.map((l) =>
          l.key === line.key ? { ...l, qty: Math.min(10, l.qty + line.qty) } : l,
        );
      }
      return [...current, line];
    });
  }, []);

  const setQty = useCallback((key: string, qty: number) => {
    setLines((current) => current.map((l) => (l.key === key ? { ...l, qty } : l)));
  }, []);

  const remove = useCallback((key: string) => {
    setLines((current) => current.filter((l) => l.key !== key));
  }, []);

  const clear = useCallback(() => setLines([]), []);

  const value = useMemo<CartValue>(
    () => ({ lines, add, setQty, remove, clear }),
    [add, clear, lines, remove, setQty],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
