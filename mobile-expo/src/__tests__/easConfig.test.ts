import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
// The same validator EAS CLI uses, so a profile that resolves here resolves there.
import { EasJsonAccessor, EasJsonUtils, Platform } from '@expo/eas-json';

/**
 * Guards `eas.json` against the schema EAS itself reads, and against the two
 * mistakes that silently produce the wrong binary:
 *   - a profile that forgets `APP_EDITION`, shipping the admin bundle to users
 *   - an internal build that produces an AAB (not installable from a link)
 */

const root = path.resolve(__dirname, '../..');
const accessor = EasJsonAccessor.fromProjectPath(root);

describe('eas.json', () => {
  it('declares the four build profiles', async () => {
    const names = await EasJsonUtils.getBuildProfileNamesAsync(accessor);
    expect(names.sort()).toEqual(
      ['preview', 'preview-admin', 'production', 'production-admin'].sort(),
    );
  });

  it('splits the two editions by APP_EDITION per profile', async () => {
    for (const [profile, edition] of [
      ['preview', 'subscriber'],
      ['production', 'subscriber'],
      ['preview-admin', 'superadmin'],
      ['production-admin', 'superadmin'],
    ] as const) {
      const resolved = await EasJsonUtils.getBuildProfileAsync(accessor, Platform.ANDROID, profile);
      expect(resolved.env?.APP_EDITION).toBe(edition);
    }
  });

  it('distributes installable APKs internally and AABs to the store', async () => {
    for (const profile of ['preview', 'preview-admin']) {
      const resolved = await EasJsonUtils.getBuildProfileAsync(accessor, Platform.ANDROID, profile);
      expect(resolved.distribution).toBe('internal');
      // @ts-expect-error android-only field on the union of profiles
      expect(resolved.buildType).toBe('apk');
    }
    for (const profile of ['production', 'production-admin']) {
      const resolved = await EasJsonUtils.getBuildProfileAsync(accessor, Platform.ANDROID, profile);
      expect(resolved.distribution).toBe('store');
      // @ts-expect-error android-only field on the union of profiles
      expect(resolved.buildType).toBe('app-bundle');
    }
  });

  it('tracks versions locally, matching android.versionCode in app.config.ts', async () => {
    const cli = await EasJsonUtils.getCliConfigAsync(accessor);
    expect(cli?.appVersionSource).toBe('local');
    expect(fs.readFileSync(path.join(root, 'app.config.ts'), 'utf8')).toContain('versionCode');
  });

  it('never hardcodes an EAS project id or an expo owner in either config', () => {
    // Both come from the environment; baking one in would bind every build to
    // an account the repository does not own.
    const easJson = fs.readFileSync(path.join(root, 'eas.json'), 'utf8');
    const appConfig = fs.readFileSync(path.join(root, 'app.config.ts'), 'utf8');
    expect(easJson).not.toMatch(/EAS_PROJECT_ID/);
    expect(easJson).not.toMatch(/"owner"/);
    expect(appConfig).toContain('process.env.EAS_PROJECT_ID');
    expect(appConfig).toContain('process.env.EAS_OWNER');
  });
});

describe('EAS-only app config inputs', () => {
  it('attaches google-services.json only when the file exists', async () => {
    const config = JSON.parse(
      execFileSync('npx', ['expo', 'config', '--json', '--type', 'prebuild'], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, GOOGLE_SERVICES_JSON: 'does-not-exist-anywhere.json' },
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
    expect(config.android.googleServicesFile).toBeUndefined();
  }, 60000);

  it('exposes extra.eas.projectId only when EAS_PROJECT_ID is set', async () => {
    const read = (env: NodeJS.ProcessEnv) =>
      JSON.parse(
        execFileSync('npx', ['expo', 'config', '--json', '--type', 'prebuild'], {
          cwd: root,
          encoding: 'utf8',
          env: { ...process.env, ...env },
          stdio: ['ignore', 'pipe', 'ignore'],
        }),
      );
    const without = read({ EAS_PROJECT_ID: '' });
    expect(without.extra.eas).toBeUndefined();
    const withId = read({ EAS_PROJECT_ID: '11111111-2222-3333-4444-555555555555' });
    expect(withId.extra.eas.projectId).toBe('11111111-2222-3333-4444-555555555555');
  }, 60000);
});
