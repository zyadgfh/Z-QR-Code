import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Unicode ranges for all emojis, checkmarks (U+2705, U+2713, U+2714), crosses (U+2715..U+2718, U+274C),
// dingbats, stars, geometric glyphs, variation selectors, and fullwidth symbols.
const EMOJI_AND_GLYPH_RE = new RegExp(
  '[' +
    '\\u{1F300}-\\u{1FAFF}' +
    '\\u{1F1E6}-\\u{1F1FF}' +
    '\\u{2600}-\\u{27BF}' +
    '\\u{2300}-\\u{23FF}' +
    '\\u{2B00}-\\u{2BFF}' +
    '\\u{25A0}-\\u{25FF}' +
    '\\u{2900}-\\u{29FF}' +
    '\\u{FF0B}' +
    '\\u{21BA}\\u{21BB}' +
  ']',
  'u'
);

const SKIP_DIRS = new Set([
  '.git',
  '.claude',
  'node_modules',
  'dist',
  'build',
  '.dart_tool',
  'coverage',
]);

// Imported third-party skill references are not application UI or project-authored content.
// Keep their upstream text intact instead of enforcing our glyph policy on vendor files.
const VENDOR_SKILL_DIRS = new Set([
  'skills/caveman',
  'skills/superpowers',
  'skills/gsap',
  'skills/apple-design',
  'skills/appledesign1',
  'skills/clean-code',
  'skills/unslop-anything',
  'skills/safe-anything',
]);

const TEXT_EXTS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.dart',
  '.html',
  '.css',
  '.md',
  '.sh',
  '.yaml',
  '.yml',
  '.json',
]);

function walkFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    const relative = path.relative(ROOT, full).split(path.sep).join('/');
    if (ent.isDirectory() && VENDOR_SKILL_DIRS.has(relative)) continue;
    if (ent.isDirectory()) {
      walkFiles(full, out);
    } else if (ent.name !== 'package-lock.json' && TEXT_EXTS.has(path.extname(ent.name))) {
      out.push(full);
    }
  }
  return out;
}

test('Zero Unicode emojis, checkmarks, or dingbats in project-authored files', () => {
  const files = walkFiles(ROOT);
  assert.ok(files.length > 80, `Expected full repo scan (>80 files), scanned ${files.length}`);

  const violations = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(EMOJI_AND_GLYPH_RE);
      if (m) {
        const rel = path.relative(ROOT, file);
        const codePoint = 'U+' + m[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
        violations.push(`${rel}:${i + 1} (${codePoint}): ${lines[i].trim().slice(0, 90)}`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found forbidden emoji/checkmark glyphs:\n${violations.slice(0, 20).join('\n')}`
  );
});

test('Web & Mobile kinetic vector icon libraries export animated checkmarks and icon primitives', () => {
  const webIcons = fs.readFileSync(
    path.join(ROOT, 'client/src/components/anim-icons.tsx'),
    'utf8'
  );
  for (const sym of [
    'export function AnimatedCheck',
    'export function AnimatedCross',
    'export function AnimatedStar',
    'export function LivePulseDot',
    'export function SocialBrandIcon',
    'export function AnimIcon',
  ]) {
    assert.ok(webIcons.includes(sym), `Missing ${sym} in client/src/components/anim-icons.tsx`);
  }
  assert.ok(
    webIcons.includes('pathLength') && webIcons.includes('motion.path'),
    'AnimatedCheck must animate SVG pathLength with spring physics'
  );

  const mobileIcons = fs.readFileSync(
    path.join(ROOT, 'mobile/lib/widgets/ui_moments/kinetic_icons.dart'),
    'utf8'
  );
  for (const sym of [
    'enum CheckStyle',
    'class AnimatedStrokeCheck',
    'class KineticIcon',
    'class AnimatedStarBadge',
    'extractPath',
  ]) {
    assert.ok(
      mobileIcons.includes(sym),
      `Missing ${sym} in mobile/lib/widgets/ui_moments/kinetic_icons.dart`
    );
  }

});
