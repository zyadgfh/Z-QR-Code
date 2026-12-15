import React, { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { AppText, Muted, Title, Heading } from '../components/typography';
import { GroupCard, SectionLabel, CardRow } from '../components/GroupCard';
import { BtnPlain, BtnTint, RowIcon } from '../components/buttons';
import { Chip } from '../components/Chip';
import { Segmented } from '../components/Segmented';
import { StretchSwitch } from '../components/StretchSwitch';
import { Stepper } from '../components/Stepper';
import { Rating } from '../components/Rating';
import { StepTrack } from '../components/StepTrack';
import { RollingNumber } from '../components/RollingNumber';
import { SwipeConfirm } from '../components/SwipeConfirm';
import { EmptyState, KineticCheck, Meter, Skeleton, SkeletonList } from '../components/feedback';
import { Field } from '../components/Field';
import { AppHeader } from '../components/AppHeader';

/**
 * Development-only component gallery. It is registered on the navigator but is
 * not reachable from any shipped flow: no button anywhere pushes it. It exists
 * so the component kit can be inspected in both themes and both languages.
 */
export default function KitchenSinkScreen(): React.ReactElement {
  const { tokens, isDark } = useTheme();
  const { strings, lang } = useLang();
  const insets = useSafeAreaInsets();
  const [segment, setSegment] = useState('a');
  const [sw, setSw] = useState(true);
  const [qty, setQty] = useState(2);
  const [rating, setRating] = useState(3);
  const [field, setField] = useState('');

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bg }}>
      <AppHeader title="Kitchen sink" subtitle={`${lang} · ${isDark ? 'dark' : 'light'}`} showBack />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}>
        <Title>{`Kitchen sink · ${lang}`}</Title>
        <Muted>{`tint ${tokens.tint} · bg ${tokens.bg} · surface ${tokens.surface}`}</Muted>

        <SectionLabel>Buttons</SectionLabel>
        <GroupCard padded style={styles.gap}>
          <BtnTint label={strings.openMenu} onPress={() => {}} />
          <BtnPlain label={strings.retry} onPress={() => {}} icon="refresh-outline" />
          <RowIcon icon="storefront-outline" />
        </GroupCard>

        <SectionLabel>Chips and segments</SectionLabel>
        <View style={styles.wrap}>
          <Chip label="neutral" />
          <Chip label="tint" tone="tint" />
          <Chip label="amber" tone="amber" />
          <Chip label="red" tone="red" />
          <Chip label="green" tone="green" />
          <Chip label="sky" tone="sky" />
          <Chip label="selected" selected />
        </View>
        <Segmented
          value={segment}
          onChanged={setSegment}
          items={[
            { value: 'a', label: strings.ordersTab, icon: 'receipt-outline' },
            { value: 'b', label: strings.kdsTab, icon: 'flame-outline' },
            { value: 'c', label: strings.posTab, icon: 'calculator-outline' },
          ]}
        />

        <SectionLabel>Controls</SectionLabel>
        <GroupCard>
          <CardRow first style={styles.rowBetween}>
            <AppText weight="semibold">StretchSwitch</AppText>
            <StretchSwitch value={sw} onChanged={setSw} label="switch" />
          </CardRow>
          <CardRow style={styles.rowBetween}>
            <AppText weight="semibold">Stepper</AppText>
            <Stepper value={qty} min={0} max={10} onChanged={setQty} />
          </CardRow>
          <CardRow>
            <AppText weight="semibold">Rating</AppText>
            <Rating value={rating} onChanged={setRating} />
          </CardRow>
          <CardRow>
            <AppText weight="semibold">Field</AppText>
            <Field label="Field" value={field} onChangeText={setField} icon="at-outline" />
          </CardRow>
          <CardRow>
            <SwipeConfirm label={strings.swipeToSend} onConfirm={() => {}} />
          </CardRow>
        </GroupCard>

        <SectionLabel>Progress and numbers</SectionLabel>
        <GroupCard padded style={styles.gap}>
          <StepTrack activeStep={1} />
          <RollingNumber value={12840} suffix={strings.isAr ? ' ج.م' : ' EGP'} color={tokens.tint} />
          <Meter ratio={0.64} />
          <View style={styles.row}>
            <KineticCheck size={44} />
            <Skeleton width={140} height={12} />
          </View>
        </GroupCard>

        <SectionLabel>States</SectionLabel>
        <GroupCard>
          <EmptyState
            icon="bag-handle-outline"
            title={strings.emptyCart}
            description={strings.emptyCartDesc}
            actionLabel={strings.browseMenu}
            onAction={() => {}}
          />
        </GroupCard>
        <SkeletonList rows={2} />
        <Heading>{strings.money(85)}</Heading>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  gap: { gap: 12 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
});
