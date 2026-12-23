import fs from 'node:fs';
import path from 'node:path';
import type { ExpoConfig } from 'expo/config';

/**
 * Guards the shipped configuration, not just the JS bundle.
 *
 * `expo export` only bundles JavaScript, so a wrong icon path or a dropped
 * permission compiles fine and only fails at `expo prebuild` / Gradle time.
 * These assertions run on every `npm test` instead.
 */

const root = path.resolve(__dirname, '../..');
const configSource = fs.readFileSync(path.join(root, 'app.config.ts'), 'utf8');

const googleServices = JSON.parse(fs.readFileSync(path.join(root, 'google-services.json'), 'utf8')) as {
  project_info: { project_id: string; project_number: string };
  client: {
    client_info: { mobilesdk_app_id: string; android_client_info: { package_name: string } };
  }[];
};

/** Evaluates the real config for one edition, with none of the FIREBASE_* env set. */
function loadConfig(env: Record<string, string>): ExpoConfig {
  const saved = process.env;
  process.env = { ...saved, ...env };
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('FIREBASE_') || key === 'GOOGLE_SERVICES_JSON') delete process.env[key];
  }
  try {
    let config: ExpoConfig | undefined;
    jest.isolateModules(() => {
      config = require('../../app.config').default({ config: {} });
    });
    return config as ExpoConfig;
  } finally {
    process.env = saved;
  }
}

describe('app.config.ts', () => {
  it('does not point at asset paths that do not exist', () => {
    // `./assets/images/...` was the original bug: the files live in `./assets`.
    expect(configSource).not.toMatch(/assets\/images\//);
    expect(fs.existsSync(path.join(root, 'assets', 'icon.png'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'assets', 'splash-icon.png'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'assets', 'android-icon-foreground.png'))).toBe(true);
  });

  it('declares the minimal permission posture from the Flutter manifest', () => {
    const subscriber = configSource.slice(configSource.indexOf('permissions: ['));
    expect(subscriber).toContain('android.permission.INTERNET');
    expect(subscriber).toContain('android.permission.VIBRATE');
    expect(subscriber).toContain('android.permission.CAMERA');
    expect(subscriber).toContain('android.permission.POST_NOTIFICATIONS');
  });

  it('keeps cleartext traffic off in release builds', () => {
    expect(configSource).toContain('usesCleartextTraffic: false');
  });

  it('blocks the dangerous permissions libraries like to inject', () => {
    for (const permission of [
      'REQUEST_INSTALL_PACKAGES',
      'SYSTEM_ALERT_WINDOW',
      'QUERY_ALL_PACKAGES',
      'READ_PHONE_STATE',
      'RECORD_AUDIO',
      'AD_ID',
    ]) {
      expect(configSource).toContain(permission);
    }
  });

  it('registers the camera-optional plugin', () => {
    expect(configSource).toContain("'./plugins/withCameraOptional'");
    expect(fs.existsSync(path.join(root, 'plugins', 'withCameraOptional.js'))).toBe(true);
  });

  it.each([
    ['subscriber', 'com.zqrmenu.app', 'zqr_merchant_alerts'],
    ['superadmin', 'com.zqrmenu.admin', 'zqr_admin_alerts'],
  ])('gives the %s edition everything a push build needs', (edition, packageName, channel) => {
    const config = loadConfig({ APP_EDITION: edition });
    expect(config.android?.package).toBe(packageName);
    expect(config.android?.permissions).toContain('android.permission.POST_NOTIFICATIONS');
    expect(config.android?.googleServicesFile).toBe('google-services.json');
    const plugin = config.plugins?.find((entry) => Array.isArray(entry) && entry[0] === 'expo-notifications');
    expect((plugin as [string, { defaultChannel: string }])[1].defaultChannel).toBe(channel);
    // no FIREBASE_* env here: the project still comes from google-services.json
    expect(config.extra?.firebase.projectId).toBe(googleServices.project_info.project_id);
  });

  it('keeps google-services.json and the eas.json profiles on the same Firebase app', () => {
    const profiles = JSON.parse(fs.readFileSync(path.join(root, 'eas.json'), 'utf8')).build as Record<
      string,
      { env: Record<string, string> }
    >;
    for (const { env } of Object.values(profiles)) {
      const packageName = env.APP_EDITION === 'superadmin' ? 'com.zqrmenu.admin' : 'com.zqrmenu.app';
      const client = googleServices.client.find(
        (entry) => entry.client_info.android_client_info.package_name === packageName,
      );
      expect(client?.client_info.mobilesdk_app_id).toBe(env.FIREBASE_APP_ID_ANDROID);
      expect(googleServices.project_info.project_id).toBe(env.FIREBASE_PROJECT_ID);
      expect(googleServices.project_info.project_number).toBe(env.FIREBASE_MESSAGING_SENDER_ID);
    }
  });

  it('ships both editions with distinct package ids and schemes', () => {
    expect(configSource).toContain('com.zqrmenu.app');
    expect(configSource).toContain('com.zqrmenu.admin');
    expect(configSource).toContain('zqrmenuadmin');
  });
});
