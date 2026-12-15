import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { OrderTicket } from '../api/types';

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
  MerchantShell: { role: string };
  PlatformAdminShell: undefined;
  KitchenSink: undefined;
};

export type RootScreen<T extends keyof RootStackParamList> = NativeStackScreenProps<
  RootStackParamList,
  T
>;
