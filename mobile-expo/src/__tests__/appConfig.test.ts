import fs from 'node:fs';
import path from 'node:path';

/**
 * Guards the shipped configuration, not just the JS bundle.
 *
 * `expo export` only bundles JavaScript, so a wrong icon path or a dropped
 * permission compiles fine and only fails at `expo prebuild` / Gradle time.
 * These assertions run on every `npm test` instead.
 */

const root = path.resolve(__dirname, '../..');
const configSource = fs.readFileSync(path.join(root, 'app.config.ts'), 'utf8');

describe('app.config.ts', () => {
  it('does not point at asset paths that do not exist', () => {
    // `./assets/images/...` was the original bug: the files live in `./assets`.
    expect(configSource).not.toMatch(/assets\/images\//);
    expect(fs.existsSync(path.join(root, 'assets', 'icon.png'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'assets', 'splash-icon.png'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'assets', 'android-icon-foreground.png'))).toBe(true);
  });

  it('declares the minimal permission posture from the Flutter manifest', () => {
    const subscriber = configSource.slice(configSource.indexOf('permissions: isAdmin'));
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

  it('ships both editions with distinct package ids and schemes', () => {
    expect(configSource).toContain('com.zqrmenu.app');
    expect(configSource).toContain('com.zqrmenu.admin');
    expect(configSource).toContain('zqrmenuadmin');
  });
});
