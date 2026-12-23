import React from 'react';
import { Linking, StyleSheet } from 'react-native';
import { useLang } from '../i18n/LangProvider';
import type { MerchantPushState } from '../notifications/useMerchantPush';
import type { PushFailureReason } from '../notifications/push';
import { GroupCard } from './GroupCard';
import { AppText, Muted } from './typography';
import { BtnPlain } from './buttons';

const FAILURES: Record<Exclude<PushFailureReason, 'not_eligible'>, { ar: string; en: string }> = {
  unsupported: {
    ar: 'هذا الجهاز لا يدعم إشعارات الطلبات',
    en: 'Order notifications are not supported on this device',
  },
  not_configured: {
    ar: 'هذه النسخة من التطبيق مبنية بلا إعداد إشعارات',
    en: 'This build of the app has no push configuration',
  },
  permission_denied: {
    ar: 'إذن الإشعارات مرفوض، فالطلبات الجديدة لن تصلك كإشعار',
    en: 'Notifications are not allowed, so new orders will not alert you',
  },
  no_token: {
    ar: 'تعذر الحصول على عنوان الإشعارات من Google',
    en: 'Could not get a notification address from Google',
  },
  rejected: {
    ar: 'لم يحفظ الخادم هذا الجهاز لاستقبال الإشعارات',
    en: 'The server did not save this device for notifications',
  },
};

/**
 * Order-alert state of this device. `verbose` also shows the healthy state (the
 * settings tab); otherwise only a problem is shown, and nothing for roles that
 * are not alerted.
 */
export function PushStatus({
  state,
  onRetry,
  verbose = false,
}: {
  state: MerchantPushState;
  onRetry: () => void;
  verbose?: boolean;
}): React.ReactElement | null {
  const { strings, lang } = useLang();
  const ar = lang === 'ar';

  // no shop selected yet (or a demo session): there is nothing to report
  if (state.status === 'waiting') return null;
  if (state.status !== 'done' || state.ok) {
    if (!verbose) return null;
    const registered = state.status === 'done';
    return (
      <GroupCard padded>
        <AppText weight="semibold" size={13.5}>
          {registered
            ? ar
              ? 'إشعارات الطلبات: هذا الجهاز مسجَّل'
              : 'Order notifications: this device is registered'
            : ar
              ? 'إشعارات الطلبات: جارٍ التسجيل'
              : 'Order notifications: registering'}
        </AppText>
      </GroupCard>
    );
  }
  if (state.reason === 'not_eligible') return null;
  // nothing the user can do about it, so it stays out of the orders list
  if (state.reason === 'unsupported' && !verbose) return null;

  const canFix = state.reason !== 'unsupported' && state.reason !== 'not_configured';
  const needsSettings = state.reason === 'permission_denied';
  return (
    <GroupCard padded style={styles.gap}>
      <AppText weight="semibold" size={13.5}>
        {FAILURES[state.reason][ar ? 'ar' : 'en']}
      </AppText>
      {state.detail ? <Muted size={11.5}>{state.detail}</Muted> : null}
      {canFix ? (
        <BtnPlain
          label={needsSettings ? (ar ? 'فتح إعدادات الإشعارات' : 'Open notification settings') : strings.retry}
          onPress={needsSettings ? () => void Linking.openSettings().catch(() => {}) : onRetry}
        />
      ) : null}
    </GroupCard>
  );
}

const styles = StyleSheet.create({ gap: { gap: 10 } });
