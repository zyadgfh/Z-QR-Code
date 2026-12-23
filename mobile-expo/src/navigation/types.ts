import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { OrderTicket } from '../api/types';
import type { AdminPushTab, MerchantPushParam } from '../notifications/routing';

export type RootStackParamList = {
  Home: undefined;
  Menu: { slug: string; table?: number | null };
  Checkout: {
    slug: string;
    table: number | null;
    currency: string;
  };
  OrderStatus: { ticket?: OrderTicket; orderId?: string; currency: string };
  MerchantLogin: { initialRole?: 'merchant' | 'platform_admin'; lockRole?: boolean };
  PasswordRecovery: { identifier?: string };
  ForceChangePassword: undefined;
  /** `push` is set when a tapped notification opened the shell */
  MerchantShell: { role: string; push?: MerchantPushParam };
  PlatformAdminShell: { tab?: AdminPushTab; pushId?: string } | undefined;
  KitchenSink: undefined;
};

export type RootScreen<T extends keyof RootStackParamList> = NativeStackScreenProps<
  RootStackParamList,
  T
>;
