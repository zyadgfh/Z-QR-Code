import React, { useEffect, useState } from 'react';
import { I18nManager, StatusBar, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, DefaultTheme, DarkTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import * as NavigationBar from 'expo-navigation-bar';
import { Platform } from 'react-native';

import { ThemeProvider, useTheme } from './theme/ThemeProvider';
import { LangProvider, useLang } from './i18n/LangProvider';
import { ApiProvider } from './api/ApiProvider';
import { CartProvider } from './state/CartContext';
import { ShopProvider } from './state/ShopContext';
import { IS_ADMIN_EDITION } from './api/config';
import type { RootStackParamList } from './navigation/types';
import { linking } from './navigation/linking';
import { navigationRef } from './navigation/rootNavigation';
import { useDeepLinks } from './navigation/useDeepLinks';
import { usePushTaps } from './notifications/usePushTaps';
import { fonts } from './theme/tokens';

import HomeScreen from './screens/HomeScreen';
import MenuScreen from './screens/MenuScreen';
import CheckoutScreen from './screens/CheckoutScreen';
import OrderStatusScreen from './screens/OrderStatusScreen';
import MerchantLoginScreen from './screens/MerchantLoginScreen';
import PasswordRecoveryScreen from './screens/PasswordRecoveryScreen';
import ForceChangePasswordScreen from './screens/ForceChangePasswordScreen';
import MerchantShellScreen from './screens/MerchantShellScreen';
import PlatformAdminShellScreen from './screens/PlatformAdminShellScreen';
import KitchenSinkScreen from './screens/KitchenSinkScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();

void SplashScreen.preventAutoHideAsync().catch(() => {
  // already hidden or unsupported platform
});

// Arabic is the default language and the layout must be RTL on first launch.
// `allowRTL` is the supported call; `forceRTL` needs an app restart and breaks
// hot reload, so it is deliberately not used.
I18nManager.allowRTL(true);
// `swapLeftAndRightInRTL` is a native-only API: react-native-web does not
// implement it, so calling it unguarded crashes the app on web with
// "swapLeftAndRightInRTL is not a function".
if (typeof I18nManager.swapLeftAndRightInRTL === 'function') {
  I18nManager.swapLeftAndRightInRTL(true);
}

function Navigation(): React.ReactElement {
  const { tokens, isDark } = useTheme();
  const { strings } = useLang();
  const [navigationReady, setNavigationReady] = useState(false);
  useDeepLinks(!IS_ADMIN_EDITION);
  usePushTaps(navigationReady);

  const navTheme = {
    ...(isDark ? DarkTheme : DefaultTheme),
    colors: {
      ...(isDark ? DarkTheme : DefaultTheme).colors,
      background: tokens.bg,
      card: tokens.bg,
      text: tokens.text,
      border: tokens.border,
      primary: tokens.tint,
    },
  };

  useEffect(() => {
    if (Platform.OS !== 'web') {
      NavigationBar.setStyle(isDark ? 'dark' : 'light');
    }
  }, [isDark]);

  return (
    <NavigationContainer
      ref={navigationRef}
      theme={navTheme}
      linking={linking}
      onReady={() => setNavigationReady(true)}
    >
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: tokens.bg },
          animation: 'slide_from_left',
        }}
      >
        {IS_ADMIN_EDITION ? (
          // The super admin build has no customer UI at all.
          <>
            <Stack.Screen name="MerchantLogin" component={MerchantLoginScreen} initialParams={{ initialRole: 'platform_admin', lockRole: true }} />
            <Stack.Screen name="ForceChangePassword" component={ForceChangePasswordScreen} />
            <Stack.Screen name="PasswordRecovery" component={PasswordRecoveryScreen} />
            <Stack.Screen name="PlatformAdminShell" component={PlatformAdminShellScreen} />
            <Stack.Screen name="KitchenSink" component={KitchenSinkScreen} />
          </>
        ) : (
          <>
            <Stack.Screen name="Home" component={HomeScreen} />
            <Stack.Screen name="Menu" component={MenuScreen} />
            <Stack.Screen name="Checkout" component={CheckoutScreen} />
            <Stack.Screen name="OrderStatus" component={OrderStatusScreen} />
            <Stack.Screen name="MerchantLogin" component={MerchantLoginScreen} />
            <Stack.Screen name="ForceChangePassword" component={ForceChangePasswordScreen} />
            <Stack.Screen name="PasswordRecovery" component={PasswordRecoveryScreen} />
            <Stack.Screen name="MerchantShell" component={MerchantShellScreen} />
            {/* The subscriber build can also sign in the platform owner from the
                role tab; the admin shell is mounted for that role only. */}
            <Stack.Screen name="PlatformAdminShell" component={PlatformAdminShellScreen} />
            <Stack.Screen name="KitchenSink" component={KitchenSinkScreen} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

export default function App(): React.ReactElement {
  const [loaded, error] = useFonts({
    [fonts.regular]: require('../assets/fonts/IBMPlexSansArabic_400Regular.ttf'),
    [fonts.medium]: require('../assets/fonts/IBMPlexSansArabic_500Medium.ttf'),
    [fonts.semibold]: require('../assets/fonts/IBMPlexSansArabic_600SemiBold.ttf'),
    [fonts.bold]: require('../assets/fonts/IBMPlexSansArabic_700Bold.ttf'),
    [fonts.display]: require('../assets/fonts/NotoNaskhArabic_700Bold.ttf'),
  });

  useEffect(() => {
    if (loaded || error) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [loaded, error]);

  if (!loaded && !error) {
    return <View style={styles.boot} />;
  }

  return (
    <SafeAreaProvider>
      <LangProvider initialLang="ar">
        <ThemeProvider initialMode="system">
          <ApiProvider>
            <ShopProvider>
              <CartProvider>
                <Navigation />
              </CartProvider>
            </ShopProvider>
          </ApiProvider>
        </ThemeProvider>
      </LangProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  boot: { flex: 1, backgroundColor: '#f7f2e9' },
});
