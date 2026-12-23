import fs from 'node:fs';
import path from 'node:path';
import type { ExpoConfig, ConfigContext } from 'expo/config';

// Two shipped editions, mirroring the Flutter product flavors:
//   subscriber  -> com.zqrmenu.app    (customers, merchants, staff)
//   superadmin  -> com.zqrmenu.admin  (platform owner only)
// Select with APP_EDITION=superadmin. Defaults to subscriber.
const edition =
  (process.env.APP_EDITION ?? 'subscriber').toLowerCase() === 'superadmin'
    ? 'superadmin'
    : 'subscriber';
const isAdmin = edition === 'superadmin';

// Deep-link host for Android App Links (same default as the Flutter build).
const appLinksHost = process.env.APPLINKS_HOST ?? 'z-qr-menu.vercel.app';

// API base URL baked into the JS bundle as an extra. The runtime still prefers
// a base URL the user saved in settings, then this value, then the default.
const apiBaseUrl =
  process.env.EXPO_PUBLIC_API_BASE_URL ??
  process.env.ZQR_API_BASE_URL ??
  process.env.API_BASE_URL ??
  'https://z-qr-menu.vercel.app';

// Offline demo flag, equivalent to --dart-define=ZQR_ALLOW_OFFLINE_DEMO=true
const allowOfflineDemo = (process.env.ZQR_ALLOW_OFFLINE_DEMO ?? 'false').toLowerCase() === 'true';

// EAS project linkage. The config is dynamic, so `eas init` cannot write
// `extra.eas.projectId` for us; it has to come from the environment (the build
// profile in eas.json, an EAS secret, or the shell). Left unset, local builds
// and `expo export` keep working without any EAS account.
const easProjectId = (process.env.EAS_PROJECT_ID ?? '').trim() || undefined;
const easOwner = (process.env.EAS_OWNER ?? '').trim() || undefined;

// Firebase on Android needs `google-services.json` next to this file. It is
// committed (client identifiers only, no secret) and holds both editions; without
// it push registration is skipped at runtime.
// GOOGLE_SERVICES_JSON lets EAS file variables supply it from a secret.
// EAS resolves android.googleServicesFile against the project root and refuses
// an absolute path ("should be a relative path"), so the value stays relative.
// The existence check still uses the resolved path, so a missing file leaves the
// field out instead of failing prebuild.
const googleServicesRelativePath = (
  process.env.GOOGLE_SERVICES_JSON ?? 'google-services.json'
).trim();
const googleServicesFile = fs.existsSync(path.resolve(__dirname, googleServicesRelativePath))
  ? googleServicesRelativePath
  : undefined;

// The app registers for push only when it knows a Firebase project. The value
// falls back to google-services.json, so a build made without the eas.json env
// (a local `expo run:android`, a new profile) does not silently ship without push.
function googleServicesProjectId(): string {
  if (!googleServicesFile) return '';
  const parsed = JSON.parse(fs.readFileSync(path.resolve(__dirname, googleServicesFile), 'utf8')) as {
    project_info?: { project_id?: string };
  };
  return parsed.project_info?.project_id ?? '';
}

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: isAdmin ? 'Z QR Admin' : 'Z QR Code',
  slug: isAdmin ? 'z-qr-menu-admin' : 'z-qr-menu',
  scheme: isAdmin ? 'zqrmenuadmin' : 'zqrmenu',
  version: '1.2.0',
  ...(easOwner ? { owner: easOwner } : {}),
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  assetBundlePatterns: ['assets/fonts/*', 'assets/*'],
  ios: {
    // No iOS project exists for this product yet; the bundle id is a placeholder
    // and nothing here has been built or tested on an iOS device.
    bundleIdentifier: isAdmin ? 'com.zqrmenu.admin' : 'com.zqrmenu.app',
    supportsTablet: false,
  },
  android: {
    package: isAdmin ? 'com.zqrmenu.admin' : 'com.zqrmenu.app',
    versionCode: 4,
    // The four permissions from the Flutter manifest, declared explicitly for
    // both editions: each one receives pushes, and Android 13+ shows no
    // permission prompt without POST_NOTIFICATIONS in the app's own manifest.
    permissions: [
      'android.permission.INTERNET',
      'android.permission.VIBRATE',
      'android.permission.CAMERA',
      'android.permission.POST_NOTIFICATIONS',
    ],
    predictiveBackGestureEnabled: false,
    // Minimum posture copied from the Flutter manifest: INTERNET and VIBRATE
    // come from the libraries, CAMERA (optional) from expo-camera and
    // POST_NOTIFICATIONS from expo-notifications. Everything else is blocked.
    blockedPermissions: [
      'android.permission.REQUEST_INSTALL_PACKAGES',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.QUERY_ALL_PACKAGES',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.READ_PHONE_STATE',
      'android.permission.RECORD_AUDIO',
      'com.google.android.gms.permission.AD_ID',
    ],
    // Only attached when the file actually exists, so `expo prebuild` never
    // fails on a missing google-services.json for people who do not build push.
    ...(googleServicesFile ? { googleServicesFile } : {}),
    adaptiveIcon: {
      foregroundImage: './assets/android-icon-foreground.png',
      monochromeImage: './assets/android-icon-monochrome.png',
      backgroundColor: '#f7f2e9',
    },
    // Android App Links, mirroring the Flutter intent filters.
    intentFilters: isAdmin
      ? []
      : [
          {
            action: 'VIEW',
            autoVerify: true,
            data: [
              { scheme: 'https', host: appLinksHost, pathPattern: '/.*/t/.*' },
              { scheme: 'https', host: appLinksHost, pathPattern: '/.*/o/.*' },
            ],
            category: ['BROWSABLE', 'DEFAULT'],
          },
        ],
  },
  web: {
    bundler: 'metro',
    output: 'single',
    favicon: './assets/favicon.png',
  },
  plugins: [
    [
      'expo-splash-screen',
      {
        image: './assets/splash-icon.png',
        resizeMode: 'contain',
        backgroundColor: '#f7f2e9',
      },
    ],
    'expo-secure-store',
    './plugins/withCameraOptional',
    [
      'expo-camera',
      {
        cameraPermission: isAdmin
          ? 'Z QR Admin does not use the camera.'
          : 'Used only to scan the QR code printed on your table.',
        recordAudioAndroid: false,
      },
    ],
    [
      'expo-notifications',
      {
        icon: './assets/android-icon-monochrome.png',
        color: '#007aff',
        // The channel each edition creates; the ids match src/notifications/push.ts.
        defaultChannel: isAdmin ? 'zqr_admin_alerts' : 'zqr_merchant_alerts',
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          minSdkVersion: 24,
          compileSdkVersion: 37,
          targetSdkVersion: 35,
          usesCleartextTraffic: false,
        },
      },
    ],
  ],
  extra: {
    edition,
    apiBaseUrl,
    allowOfflineDemo,
    appLinksHost,
    // Present only when EAS_PROJECT_ID is set; `expo export` and local
    // prebuild do not need it.
    ...(easProjectId ? { eas: { projectId: easProjectId } } : {}),
    // Public client identifiers, set per profile in eas.json. The native side
    // reads google-services.json, not these.
    firebase: {
      apiKey: process.env.FIREBASE_API_KEY ?? '',
      projectId: process.env.FIREBASE_PROJECT_ID || googleServicesProjectId(),
      messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID ?? '',
      appId: process.env.FIREBASE_APP_ID_ANDROID ?? '',
    },
  },
});
