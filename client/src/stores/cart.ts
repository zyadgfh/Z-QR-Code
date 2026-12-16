import { create } from 'zustand';

export type CartOption = {
  option_id: string;
  group_name: string;
  option_name: string;
  name_en: string | null;
  price_delta: number;
};

export type CartBranch = { id: string; name: string; address: string | null };

export type CartLine = {
  key: string;
  item_id: string;
  name: string;
  name_en: string | null;
  unit_price: number;
  qty: number;
  options: CartOption[];
  /** ملاحظة على الصنف نفسه (بدون بصل، حار زيادة) */
  note?: string;
};

type CartState = {
  bySlug: Record<string, CartLine[]>;
  currencyBySlug: Record<string, string>;
  branchBySlug: Record<string, string>;
  branchesBySlug: Record<string, CartBranch[]>;
  setCurrency: (slug: string, currency: string) => void;
  setBranches: (slug: string, branches: CartBranch[]) => void;
  setBranch: (slug: string, branchId: string) => void;
  add: (slug: string, line: CartLine) => void;
  setQty: (slug: string, key: string, qty: number) => void;
  setNote: (slug: string, key: string, note: string) => void;
  remove: (slug: string, key: string) => void;
  clear: (slug: string) => void;
};

const KEY = 'qm-cart';

function load(): Record<string, CartLine[]> {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    return {};
  }
}

function save(state: CartState) {
  localStorage.setItem(KEY, JSON.stringify(state.bySlug));
}

function loadBranches(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem('qm-branch') || '{}');
  } catch {
    return {};
  }
}

function saveBranches(b: Record<string, string>) {
  localStorage.setItem('qm-branch', JSON.stringify(b));
}

export const lineTotal = (l: CartLine) =>
  Math.round(l.qty * l.unit_price * 100) / 100;

export const useCart = create<CartState>((set, get) => ({
  bySlug: load(),
  currencyBySlug: {},
  setCurrency: (slug, currency) => set({ currencyBySlug: { ...get().currencyBySlug, [slug]: currency } }),
  branchBySlug: loadBranches(),
  branchesBySlug: {},
  setBranches: (slug, branches) => {
    set({ branchesBySlug: { ...get().branchesBySlug, [slug]: branches } });
  },
  setBranch: (slug, branchId) => {
    const next = { ...get().branchBySlug, [slug]: branchId };
    set({ branchBySlug: next });
    saveBranches(next);
  },
  add: (slug, line) => {
    const cur = get().bySlug[slug] || [];
    const existing = cur.find(
      (l) =>
        l.item_id === line.item_id &&
        (l.note || '') === (line.note || '') &&
        JSON.stringify(l.options.map((o) => o.option_id).sort()) ===
          JSON.stringify(line.options.map((o) => o.option_id).sort())
    );
    const next = existing
      ? cur.map((l) => (l === existing ? { ...l, qty: Math.min(10, l.qty + line.qty) } : l))
      : [...cur, line];
    set({ bySlug: { ...get().bySlug, [slug]: next } });
    save(get());
  },
  setQty: (slug, key, qty) => {
    const next = (get().bySlug[slug] || [])
      .map((l) => (l.key === key ? { ...l, qty } : l))
      .filter((l) => l.qty > 0);
    set({ bySlug: { ...get().bySlug, [slug]: next } });
    save(get());
  },
  setNote: (slug, key, note) => {
    const clean = String(note || '').slice(0, 120);
    const next = (get().bySlug[slug] || []).map((l) => (l.key === key ? { ...l, note: clean } : l));
    set({ bySlug: { ...get().bySlug, [slug]: next } });
    save(get());
  },
  remove: (slug, key) => {
    const next = (get().bySlug[slug] || []).filter((l) => l.key !== key);
    set({ bySlug: { ...get().bySlug, [slug]: next } });
    save(get());
  },
  clear: (slug) => {
    set({ bySlug: { ...get().bySlug, [slug]: [] } });
    save(get());
  },
}));
