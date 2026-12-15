import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import type { MenuItem, OptionChoice, OptionGroup } from '../api/types';
import { missingRequiredGroups, selectedOptions } from '../api/types';
import { Sheet } from './Sheet';
import { Stepper } from './Stepper';
import { BtnTint } from './buttons';
import { AppText, Muted } from './typography';

/**
 * Item customize sheet. Required groups block adding until they are satisfied,
 * price deltas update the running total immediately.
 */
export function ItemSheet({
  item,
  currency,
  onClose,
  onAdd,
}: {
  item: MenuItem | null;
  currency: string;
  onClose: () => void;
  onAdd: (options: OptionChoice[], qty: number) => void;
}): React.ReactElement {
  const { tokens } = useTheme();
  const { strings, lang } = useLang();
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    if (!item) return;
    const initial: Record<string, string[]> = {};
    for (const group of item.groups) {
      if (group.single && group.required && group.options[0]) {
        initial[group.id] = [group.options[0].id];
      } else {
        initial[group.id] = [];
      }
    }
    setChosen(initial);
    setQty(1);
    setAdded(false);
  }, [item]);

  const options = useMemo(() => (item ? selectedOptions(item, chosen) : []), [chosen, item]);
  const unit = (item?.price ?? 0) + options.reduce((sum, o) => sum + o.priceDelta, 0);
  const missing = item ? missingRequiredGroups(item, chosen) : [];

  const toggle = (group: OptionGroup, choice: OptionChoice): void => {
    setChosen((current) => {
      const picked = current[group.id] ?? [];
      if (group.single) return { ...current, [group.id]: [choice.id] };
      const next = picked.includes(choice.id)
        ? picked.filter((id) => id !== choice.id)
        : [...picked, choice.id];
      return { ...current, [group.id]: next };
    });
  };

  if (!item) return <></>;

  return (
    <Sheet visible onClose={onClose} title={lang === 'en' && item.nameEn ? item.nameEn : item.name} closeLabel={strings.close}>
      <View style={styles.body}>
        {item.description ? (
          <Muted>{lang === 'en' && item.descriptionEn ? item.descriptionEn : item.description}</Muted>
        ) : null}
        {item.groups.map((group) => (
          <View key={group.id} style={styles.group}>
            <View style={styles.groupHead}>
              <AppText weight="bold" size={14}>
                {lang === 'en' && group.nameEn ? group.nameEn : group.name}
              </AppText>
              <Muted size={11.5}>
                {group.required
                  ? lang === 'ar'
                    ? 'مطلوب'
                    : 'Required'
                  : lang === 'ar'
                    ? 'اختياري'
                    : 'Optional'}
              </Muted>
            </View>
            {group.options.map((option) => {
              const active = (chosen[group.id] ?? []).includes(option.id);
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole={group.single ? 'radio' : 'checkbox'}
                  accessibilityState={{ selected: active, checked: active }}
                  accessibilityLabel={option.name}
                  onPress={() => toggle(group, option)}
                  style={[
                    styles.option,
                    {
                      borderColor: active ? tokens.tint : tokens.border,
                      backgroundColor: active ? tokens.accentSoft : tokens.surface,
                    },
                  ]}
                >
                  <Ionicons
                    name={
                      group.single
                        ? active
                          ? 'radio-button-on'
                          : 'radio-button-off'
                        : active
                          ? 'checkbox'
                          : 'square-outline'
                    }
                    size={18}
                    color={active ? tokens.accentText : tokens.textMuted}
                  />
                  <AppText weight="medium" size={14} style={styles.flex}>
                    {lang === 'en' && option.nameEn ? option.nameEn : option.name}
                  </AppText>
                  {option.priceDelta !== 0 ? (
                    <Muted size={12}>
                      {option.priceDelta > 0 ? '+' : ''}
                      {strings.money(option.priceDelta, currency)}
                    </Muted>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ))}

        <View style={styles.footerRow}>
          <Stepper value={qty} min={1} max={10} onChanged={setQty} />
          <AppText weight="bold" size={17} color={tokens.price}>
            {strings.money(unit * qty, currency)}
          </AppText>
        </View>

        {missing.length > 0 ? (
          <Muted size={12} style={styles.warn}>
            {lang === 'ar'
              ? `اختر: ${missing.map((g) => g.name).join(' · ')}`
              : `Choose: ${missing.map((g) => g.nameEn ?? g.name).join(' · ')}`}
          </Muted>
        ) : null}

        <BtnTint
          label={
            missing.length > 0
              ? lang === 'ar'
                ? 'أكمل الاختيارات'
                : 'Complete the choices'
              : `${strings.addToCart} · ${strings.money(unit * qty, currency)}`
          }
          icon="bag-add-outline"
          disabled={missing.length > 0}
          done={added}
          doneLabel={strings.added}
          onPress={() => {
            onAdd(options, qty);
            setAdded(true);
            // The Dart sheet shows the drawn check for 360 ms, then closes.
            setTimeout(() => setAdded(false), 360);
          }}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: 14 },
  flex: { flex: 1 },
  group: { gap: 8 },
  groupHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: 1,
  },
  footerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  warn: { color: '#b45309' },
});
