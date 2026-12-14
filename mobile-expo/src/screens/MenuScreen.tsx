import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { GroupCard, GlassSurface } from '../components/GroupCard';
import { AmbientGlassBackground } from '../components/AmbientGlassBackground';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { useApi } from '../api/ApiProvider';
import type { RootScreen } from '../navigation/types';
import type { CartLine, MenuItem, ShopMenu } from '../api/types';
import { cartCount, cartTotal, cartLineKey } from '../api/types';
import { AppText, Muted } from '../components/typography';
import { BtnPlain, BtnTint, IconButton } from '../components/buttons';
import { Chip } from '../components/Chip';
import { Field } from '../components/Field';
import { EmptyState, SkeletonList, Toast } from '../components/feedback';
import { ItemSheet } from '../components/ItemSheet';
import { useCart } from '../state/CartContext';
import { KineticIcon } from '../components/KineticIcon';
import { alpha } from '../theme/tokens';

type Props = RootScreen<'Menu'>;

export default function MenuScreen({ navigation, route }: Props): React.ReactElement {
  const { slug, table } = route.params;
  const { tokens, setBrandTint } = useTheme();
  const { strings, lang } = useLang();
  const api = useApi();
  const insets = useSafeAreaInsets();

  const [menu, setMenu] = useState<ShopMenu | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const cart = useCart();
  const [item, setItem] = useState<MenuItem | null>(null);
  const [waiterNotified, setWaiterNotified] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setFailed(null);
    try {
      const data = await api.fetchPublicMenu(slug);
      setMenu(data);
      setCategoryId(data.categories[0]?.id ?? null);
      // the shop's own colour becomes the tint when the API provides one
      setBrandTint(data.brandColor ?? null);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : strings.loadMenuFailed);
    } finally {
      setLoading(false);
    }
  }, [api, setBrandTint, slug, strings.loadMenuFailed]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => () => setBrandTint(null), [setBrandTint]);

  const filtered = useMemo(() => {
    if (!menu) return [];
    const q = query.trim().toLowerCase();
    return menu.items.filter((it) => {
      // A search query searches the whole menu; the category pills only apply
      // while the query is empty. This mirrors the Flutter screen.
      if (!q && categoryId && it.categoryId !== categoryId) return false;
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        (it.nameEn ?? '').toLowerCase().includes(q) ||
        (it.description ?? '').toLowerCase().includes(q) ||
        (it.descriptionEn ?? '').toLowerCase().includes(q)
      );
    });
  }, [categoryId, menu, query]);

  const addToCart = (target: MenuItem, options: CartLine['options'], qty: number): void => {
    cart.add({ key: cartLineKey(target, options), item: target, options, qty });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setItem(null);
    setToast(strings.added);
  };

  const callWaiter = async (): Promise<void> => {
    if (!table) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    await api.callWaiter(slug, table);
    setWaiterNotified(true);
    setToast(strings.waiterCalled);
  };

  const count = cartCount(cart.lines);
  const total = cartTotal(cart.lines);
  const currency = menu?.currency ?? 'EGP';

  return (
    <AmbientGlassBackground>
      <View style={styles.flex}>
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + 8,
            backgroundColor: tokens.surface,
            borderBottomColor: tokens.separator,
          },
        ]}
      >
        <View style={styles.headerRow}>
          <IconButton icon="chevron-back" label="back" onPress={() => navigation.goBack()} />
          <View style={styles.flex}>
            <AppText weight="bold" size={17} numberOfLines={1}>
              {menu?.shopName ?? slug}
            </AppText>
            {menu ? (
              <View style={styles.badges}>
                <Chip label={menu.open ? strings.openNow : strings.closedNow} tone={menu.open ? 'green' : 'red'} />
                {menu.loyaltyEnabled ? <Chip label={strings.loyaltyPoints} tone="tint" /> : null}
              </View>
            ) : null}
          </View>
          {table ? (
            <View style={[styles.tableChip, { backgroundColor: tokens.tint }]}>
              <AppText weight="bold" size={12} color={tokens.onTint}>
                {`${strings.tableLabel} ${table}`}
              </AppText>
            </View>
          ) : (
            <Chip label={lang === 'ar' ? strings.takeawayDelivery : strings.takeaway} tone="neutral" />
          )}
          {table ? (
            <IconButton
              icon={waiterNotified ? 'notifications' : 'notifications-outline'}
              label={strings.callWaiter}
              color={tokens.accentText}
              onPress={() => void callWaiter()}
            />
          ) : null}
        </View>
        {menu?.tagline ? (
          <Muted numberOfLines={2} style={styles.tagline}>
            {menu.tagline}
          </Muted>
        ) : null}
        <Field
          label={strings.searchMenu}
          value={query}
          onChangeText={setQuery}
          icon="search-outline"
          hint={strings.searchMenu}
        />
        {menu && menu.categories.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipsRow}
          >
            {menu.categories.map((category) => (
              <Chip
                key={category.id}
                label={lang === 'en' && category.nameEn ? category.nameEn : category.name}
                selected={categoryId === category.id}
                onPress={() => setCategoryId(category.id)}
              />
            ))}
          </ScrollView>
        ) : null}
      </View>

      {loading ? (
        <SkeletonList rows={4} />
      ) : failed ? (
        <View style={styles.center}>
          <EmptyState
            icon="cloud-offline-outline"
            title={strings.loadMenuFailed}
            description={failed}
            actionLabel={strings.retry}
            onAction={() => void load()}
          />
        </View>
      ) : filtered.length === 0 ? (
        <EmptyState icon="search-outline" title={strings.noResults} description={strings.noResultsDesc} />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + (count > 0 ? 128 : 40) }]}
          showsVerticalScrollIndicator={false}
        >
          {filtered.map((entry) => (
            <Pressable
              key={entry.id}
              accessibilityRole="button"
              accessibilityLabel={entry.name}
              accessibilityState={{ disabled: entry.soldOut }}
              disabled={entry.soldOut}
              onPress={() => setItem(entry)}
            >
              <GroupCard padded style={entry.soldOut ? styles.soldOut : undefined}>
                <View style={styles.itemRow}>
                  {/* Flutter draws a 60x60 restaurant tile with a pop preset. */}
                  <View style={[styles.itemAvatar, { backgroundColor: alpha(tokens.tint, 0.1) }]}>
                    <KineticIcon name="restaurant" size={26} color={tokens.tint} preset="pop" />
                  </View>
                  <View style={styles.flex}>
                    <AppText weight="bold" size={15}>
                      {lang === 'en' && entry.nameEn ? entry.nameEn : entry.name}
                    </AppText>
                    {entry.description ? (
                      <Muted numberOfLines={2} style={styles.desc}>
                        {lang === 'en' && entry.descriptionEn ? entry.descriptionEn : entry.description}
                      </Muted>
                    ) : null}
                    <View style={styles.metaRow}>
                      <AppText weight="bold" size={14} color={tokens.price}>
                        {strings.money(entry.price, currency)}
                      </AppText>
                      {entry.calories ? <Muted size={11.5}>{`${entry.calories} kcal`}</Muted> : null}
                      {entry.allergens.length > 0 ? (
                        <Muted size={11.5} numberOfLines={1}>
                          {entry.allergens.join(' · ')}
                        </Muted>
                      ) : null}
                    </View>
                  </View>
                  {entry.soldOut ? (
                    <Chip label={lang === 'ar' ? 'نفد' : 'Sold out'} tone="red" />
                  ) : (
                    <View style={[styles.addBubble, { backgroundColor: tokens.accentSoft }]}>
                      <Ionicons name="add" size={20} color={tokens.accentText} />
                    </View>
                  )}
                </View>
              </GroupCard>
            </Pressable>
          ))}
          <Muted style={styles.footer}>{strings.itemsCount(menu?.items.length ?? 0)}</Muted>
        </ScrollView>
      )}

        {count > 0 ? (
          <View style={[styles.cartBar, { paddingBottom: insets.bottom + 12 }]}>
            <GlassSurface padded style={styles.cartBarGlass}>
              <BtnTint
                label={`${strings.viewCart} · ${strings.money(total, currency)} (${count})`}
                icon="bag-handle-outline"
                onPress={() =>
                  navigation.navigate('Checkout', { slug, table: table ?? null, currency })
                }
              />
            </GlassSurface>
          </View>
        ) : null}

        <ItemSheet
          item={item}
          currency={currency}
          onClose={() => setItem(null)}
          onAdd={(options, qty) => {
            if (item) addToCart(item, options, qty);
          }}
        />
        <Toast message={toast} onHidden={() => setToast(null)} />
      </View>
    </AmbientGlassBackground>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: {
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badges: { flexDirection: 'row', gap: 6, marginTop: 4, flexWrap: 'wrap' },
  tableChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  tagline: { lineHeight: 19 },
  chipsRow: { gap: 8, paddingVertical: 2 },
  list: { padding: 16, gap: 12 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  desc: { marginTop: 3, lineHeight: 18 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8, flexWrap: 'wrap' },
  itemAvatar: { width: 60, height: 60, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  addBubble: { width: 34, height: 34, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  soldOut: { opacity: 0.55 },
  center: { flex: 1, justifyContent: 'center' },
  footer: { textAlign: 'center', paddingVertical: 8 },
  cartBarGlass: { paddingHorizontal: 10, paddingVertical: 10, borderRadius: 22 },
  cartBar: {
    position: 'absolute',
    start: 0,
    end: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
});
