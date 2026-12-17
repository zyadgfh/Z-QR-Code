import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../../theme/ThemeProvider';
import { useLang } from '../../i18n/LangProvider';
import { useApi } from '../../api/ApiProvider';
import type { Reservation, ReservationDay, ReservationStatus } from '../../api/types';
import { RESERVATION_TRANSITIONS } from '../../api/types';
import { AppText, Muted } from '../../components/typography';
import { GroupCard } from '../../components/GroupCard';
import { BtnPlain, BtnTint } from '../../components/buttons';
import { Stepper } from '../../components/Stepper';
import { Chip } from '../../components/Chip';
import { EmptyState, SkeletonList, Toast } from '../../components/feedback';
import { Sheet } from '../../components/Sheet';
import { Field } from '../../components/Field';

const STATUS_META: Record<ReservationStatus, { ar: string; en: string; tone: 'neutral' | 'tint' | 'green' | 'red' | 'amber' }> = {
  booked: { ar: 'محجوز', en: 'Booked', tone: 'tint' },
  arrived: { ar: 'وصل', en: 'Arrived', tone: 'green' },
  no_show: { ar: 'لم يحضر', en: 'No-show', tone: 'amber' },
  cancelled: { ar: 'ملغي', en: 'Cancelled', tone: 'red' },
};

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** The phone shape `fields()` in server/services/reservations.js accepts. */
const PHONE_RE = /^[+\d][\d\s()-]{5,19}$/;

/** Shop-local `YYYY-MM-DD` for a day offset, the format the reservations routes use. */
function isoDay(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Reservations tab — wired to `GET/POST /api/shop/reservations` and
 * `PATCH /api/shop/reservations/:id` as server/routes/shop.js implements them:
 * one shop-local day per call, the server's own summary, and only the status
 * moves its NEXT map allows.
 */
export function ReservationsTab(): React.ReactElement {
  const { tokens } = useTheme();
  const { strings, lang } = useLang();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const ar = lang === 'ar';

  const [day, setDay] = useState<ReservationDay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dayOffset, setDayOffset] = useState(0);
  const [creating, setCreating] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [phone, setPhone] = useState('');
  const [partySize, setPartySize] = useState(2);
  const [time, setTime] = useState('19:30');
  const [table, setTable] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const isDemo = api.isDemoSession;
  const date = isoDay(dayOffset);

  const load = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      setDay(await api.fetchReservations(date));
    } catch (e) {
      setDay(null);
      setError(e instanceof Error ? e.message : strings.checkConnection);
    }
  }, [api, date, strings.checkConnection]);

  useEffect(() => {
    setDay(null);
    void load();
  }, [load]);

  const rows = useMemo(() => day?.reservations ?? [], [day]);
  const tableCount = day?.tableCount ?? 0;

  const dayLabel = (offset: number): string =>
    offset === 0 ? (ar ? 'اليوم' : 'Today') : offset === 1 ? (ar ? 'غدًا' : 'Tomorrow') : ar ? 'بعد غد' : 'Day after';

  const advance = async (reservation: Reservation, status: ReservationStatus): Promise<void> => {
    try {
      const updated = await api.setReservationStatus(reservation.id, status);
      setDay((current) =>
        current
          ? { ...current, reservations: current.reservations.map((r) => (r.id === updated.id ? updated : r)) }
          : current,
      );
      setToast(ar ? 'تم تحديث الحجز' : 'Reservation updated');
      await load();
    } catch (e) {
      setToast(e instanceof Error ? e.message : strings.checkConnection);
    }
  };

  const create = async (): Promise<void> => {
    const name = guestName.trim();
    if (name.length < 2 || busy) return;
    if (!PHONE_RE.test(phone.trim())) {
      setToast(ar ? 'رقم الهاتف مطلوب (6-20 رقمًا)' : 'A phone number is required (6-20 digits)');
      return;
    }
    if (!TIME_RE.test(time.trim())) {
      setToast(ar ? 'الوقت يجب أن يكون بصيغة HH:MM' : 'Time must be HH:MM');
      return;
    }
    const tableNumber = table.trim() ? Number.parseInt(table, 10) : undefined;
    if (tableNumber !== undefined && (!Number.isFinite(tableNumber) || tableNumber < 1 || tableNumber > Math.max(1, tableCount))) {
      setToast(ar ? `رقم الترابيزة يجب أن يكون بين 1 و${Math.max(1, tableCount)}` : `Table must be between 1 and ${Math.max(1, tableCount)}`);
      return;
    }
    setBusy(true);
    try {
      const created = await api.createReservation({
        customerName: name,
        phone: phone.trim() || undefined,
        date,
        time: time.trim(),
        partySize,
        tableNumber,
        note: note.trim() || undefined,
      });
      setCreating(false);
      setGuestName('');
      setPhone('');
      setNote('');
      setTable('');
      setToast(ar ? 'تم إنشاء الحجز' : 'Reservation created');
      if (created.date === date) await load();
    } catch (e) {
      setToast(e instanceof Error ? e.message : strings.checkConnection);
    } finally {
      setBusy(false);
    }
  };

  const summary = day?.summary;

  return (
    <View style={styles.flex}>
      <ScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 96 }]}>
        {isDemo ? (
          <View style={[styles.banner, { backgroundColor: tokens.warningSoft }]}>
            <AppText weight="semibold" size={11.5} color={tokens.warning}>
              {ar ? 'حجوزات تجريبية للمعاينة — ليست بيانات محل حقيقي' : 'Preview reservations — not a real shop’s data'}
            </AppText>
          </View>
        ) : null}

        <View style={styles.rowGap8}>
          {[0, 1, 2].map((offset) => (
            <Chip
              key={offset}
              label={dayLabel(offset)}
              selected={dayOffset === offset}
              tone="tint"
              onPress={() => setDayOffset(offset)}
            />
          ))}
        </View>

        {summary ? (
          <View style={styles.statsRow}>
            {[
              { key: 'bookings', label: ar ? 'حجوزات' : 'Bookings', value: summary.bookings },
              { key: 'covers', label: ar ? 'أفراد' : 'Covers', value: summary.covers },
              { key: 'arrived', label: ar ? 'حضروا' : 'Arrived', value: summary.arrived },
              { key: 'no_show', label: ar ? 'لم يحضروا' : 'No-shows', value: summary.no_show },
            ].map((stat) => (
              <GroupCard key={stat.key} padded style={styles.statCard}>
                <Muted size={11}>{stat.label}</Muted>
                <AppText weight="bold" size={17}>
                  {String(stat.value)}
                </AppText>
              </GroupCard>
            ))}
          </View>
        ) : null}

        {error ? (
          <EmptyState
            icon="cloud-offline-outline"
            title={ar ? 'تعذّر تحميل الحجوزات' : 'Could not load reservations'}
            description={error}
            actionLabel={strings.retry}
            onAction={() => void load()}
          />
        ) : day === null ? (
          <SkeletonList rows={4} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon="calendar-outline"
            title={ar ? 'لا توجد حجوزات' : 'No reservations'}
            description={
              ar
                ? 'احجز ترابيزة لزبون من الزر بالأسفل، أو تصل الحجوزات من الموقع مباشرة'
                : 'Book a table for a guest below, or reservations arrive from the site'
            }
            actionLabel={ar ? 'حجز جديد' : 'New reservation'}
            onAction={() => setCreating(true)}
          />
        ) : (
          rows.map((reservation) => {
            const meta = STATUS_META[reservation.status];
            const next = RESERVATION_TRANSITIONS[reservation.status];
            return (
              <GroupCard key={reservation.id} padded>
                <View style={styles.rowBetween}>
                  <AppText weight="bold" size={14.5} style={styles.flex} numberOfLines={1}>
                    {reservation.customerName}
                  </AppText>
                  <Chip label={ar ? meta.ar : meta.en} tone={meta.tone} />
                </View>
                <Muted size={12} style={styles.mt4}>
                  {`${reservation.time} · ${ar ? 'عدد' : 'Party'} ${reservation.partySize}${
                    reservation.tableNumber ? ` · ${strings.tableLabel} ${reservation.tableNumber}` : ''
                  }`}
                </Muted>
                {reservation.phone ? <Muted size={12}>{reservation.phone}</Muted> : null}
                {reservation.note ? (
                  <Muted size={12} style={styles.mt4}>
                    {reservation.note}
                  </Muted>
                ) : null}
                {next.length > 0 ? (
                  <View style={[styles.actions, styles.mt10]}>
                    {next.includes('arrived') ? (
                      <BtnPlain
                        label={ar ? 'وصل' : 'Arrived'}
                        tone="tint"
                        onPress={() => void advance(reservation, 'arrived')}
                      />
                    ) : null}
                    {next.includes('no_show') ? (
                      <BtnPlain label={ar ? 'لم يحضر' : 'No-show'} onPress={() => void advance(reservation, 'no_show')} />
                    ) : null}
                    {next.includes('cancelled') ? (
                      <BtnPlain
                        label={ar ? 'إلغاء' : 'Cancel'}
                        tone="danger"
                        onPress={() => void advance(reservation, 'cancelled')}
                      />
                    ) : null}
                  </View>
                ) : null}
              </GroupCard>
            );
          })
        )}
      </ScrollView>

      <View style={[styles.fabWrap, { paddingBottom: insets.bottom + 12 }]}>
        <BtnTint label={ar ? 'حجز جديد' : 'New reservation'} icon="add" onPress={() => setCreating(true)} />
      </View>

      <Sheet
        visible={creating}
        onClose={() => setCreating(false)}
        title={ar ? `حجز جديد — ${dayLabel(dayOffset)}` : `New reservation — ${dayLabel(dayOffset)}`}
      >
        <View style={styles.gap10}>
          <Field
            label={ar ? 'اسم الزبون' : 'Guest name'}
            value={guestName}
            onChangeText={setGuestName}
            maxLength={60}
          />
          <Field
            label={ar ? 'رقم الهاتف' : 'Phone (required)'}
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            maxLength={20}
          />
          <View style={styles.rowBetween}>
            <Muted size={12}>{ar ? 'عدد الأشخاص' : 'Party size'}</Muted>
            <Stepper value={partySize} min={1} max={50} size="sm" onChanged={setPartySize} />
          </View>
          <View style={styles.rowGap10}>
            <View style={styles.flex}>
              <Field label={ar ? 'الوقت (24 ساعة)' : 'Time (24h)'} value={time} onChangeText={setTime} ltr maxLength={5} />
            </View>
            <View style={styles.flex}>
              <Field
                label={ar ? 'رقم الترابيزة (اختياري)' : 'Table (optional)'}
                value={table}
                onChangeText={setTable}
                keyboardType="number-pad"
                maxLength={3}
              />
            </View>
          </View>
          {tableCount === 0 ? (
            <Muted size={11.5}>
              {ar
                ? 'المحل مش محدد له عدد ترابيزات — ينفع تحفظ الحجز من غير ترابيزة.'
                : 'This shop has no table count set, so the booking can be saved without a table.'}
            </Muted>
          ) : null}
          <Field label={ar ? 'ملاحظة' : 'Note'} value={note} onChangeText={setNote} multiline maxLength={200} />
          <BtnTint
            label={ar ? 'إنشاء الحجز' : 'Create reservation'}
            loading={busy}
            disabled={guestName.trim().length < 2}
            onPress={() => void create()}
          />
        </View>
      </Sheet>

      <Toast message={toast} onHidden={() => setToast(null)} tone="success" />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { paddingHorizontal: 16, gap: 12, paddingTop: 4 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowGap8: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  rowGap10: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statsRow: { flexDirection: 'row', gap: 8 },
  statCard: { flex: 1, gap: 2 },
  mt4: { marginTop: 4 },
  mt10: { marginTop: 10 },
  gap10: { gap: 10 },
  banner: { padding: 10, borderRadius: 12 },
  fabWrap: { position: 'absolute', start: 16, end: 16, bottom: 0 },
});
