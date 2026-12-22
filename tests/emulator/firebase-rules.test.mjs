// Real emulator run of the security rules (arena-remaining-work item 2).
//
// tests/storage-rules.test.mjs only reads the rules files as text. This suite
// boots the Firestore and Storage emulators (via `firebase emulators:exec`,
// npm run test:rules) and executes the actual behaviour:
//
//   firestore.rules — get on signals/<hmac> succeeds (the realtime signal the
//                     browser listens on), list on it is denied, every other
//                     collection is denied for get/list/write, deeper paths
//                     under signals are denied, and the staging-prefixed
//                     `<prefix>signals` collection follows the same rule.
//   storage.rules   — shops/** stays publicly readable but not writable,
//                     private-payment-proofs/** denies read and write, and any
//                     path without a matching rule is default-denied.
//
// The suite skips itself when no emulator is running so `npm test` stays
// green on machines without Java; CI runs it for real in the
// `rules-emulator` job. Project id is demo-* so it can never touch a real
// project.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const firestoreRules = readFileSync(join(ROOT, 'firestore.rules'), 'utf8');
const storageRules = readFileSync(join(ROOT, 'storage.rules'), 'utf8');

const running = Boolean(process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_EMULATOR_HUB);
const skip = running ? false : 'no emulator — run via `npm run test:rules` (firebase emulators:exec)';

/** Lazy: nothing touches the emulators unless a non-skipped test runs. */
let envPromise = null;
function testEnv() {
  if (!envPromise) envPromise = createEnv();
  return envPromise;
}

function hostAndPort(envValue) {
  const [host, port] = String(envValue).split(':');
  return { host, port: Number(port) };
}

async function createEnv() {
  const config = {
    // demo-* project ids refuse network access by construction
    projectId: 'demo-zqr-rules',
    firestore: { rules: firestoreRules },
    storage: { rules: storageRules },
  };
  // emulators:exec exports these; anything missing is discovered via the hub
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    Object.assign(config.firestore, hostAndPort(process.env.FIRESTORE_EMULATOR_HOST));
  }
  const storageHost =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || process.env.STORAGE_EMULATOR_HOST;
  if (storageHost) Object.assign(config.storage, hostAndPort(storageHost));

  const env = await initializeTestEnvironment(config);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection('signals').doc('hmac-demo').set({ v: 7, at: 1766000000000 });
    await db.collection('stg_signals').doc('hmac-demo').set({ v: 1, at: 1766000000000 });
    await db.collection('orders').doc('ord1').set({ total: 100, status: 'pending' });
    // four segments: collection/document/collection/document — below the
    // single {col}/{id} match, so only the deny-all ** rule applies
    await db.doc('signals/inner/sub/deep').set({ v: 1 });
    const bucket = ctx.storage();
    await bucket.ref('shops/shop1/logo.png').put(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    await bucket.ref('private-payment-proofs/proof1.pdf').put(new Uint8Array([0x25, 0x50, 0x44, 0x46]));
  });
  return env;
}

after(async () => {
  if (envPromise) {
    const env = await envPromise;
    await env.cleanup();
  }
});

// ------------------------------------------------------------- firestore ----

test('firestore: get on signals/<id> succeeds and carries no data beyond the version stamp', { skip }, async () => {
  const env = await testEnv();
  const snap = await env
    .unauthenticatedContext()
    .firestore()
    .collection('signals')
    .doc('hmac-demo')
    .get();
  assert.equal(snap.exists, true);
  assert.deepEqual(snap.data(), { v: 7, at: 1766000000000 });
});

test('firestore: get on the staging-prefixed <prefix>signals collection succeeds too', { skip }, async () => {
  const env = await testEnv();
  const snap = await env
    .unauthenticatedContext()
    .firestore()
    .collection('stg_signals')
    .doc('hmac-demo')
    .get();
  assert.equal(snap.exists, true);
});

test('firestore: list on signals is denied — authenticated and not', { skip }, async () => {
  const env = await testEnv();
  await assertFails(env.unauthenticatedContext().firestore().collection('signals').get());
  await assertFails(env.authenticatedContext('u1').firestore().collection('signals').get());
});

test('firestore: a collection-group query over signals is denied', { skip }, async () => {
  const env = await testEnv();
  await assertFails(env.unauthenticatedContext().firestore().collectionGroup('signals').get());
});

test('firestore: get, list and write on any other collection are denied', { skip }, async () => {
  const env = await testEnv();
  const anon = env.unauthenticatedContext().firestore();
  await assertFails(anon.collection('orders').doc('ord1').get());
  await assertFails(anon.collection('orders').get());
  await assertFails(anon.collection('orders').doc('forged').set({ total: 0 }));

  const signedIn = env.authenticatedContext('u1').firestore();
  await assertFails(signedIn.collection('orders').doc('ord1').get());
  await assertFails(signedIn.collection('orders').get());
  await assertFails(signedIn.collection('settings').doc('default').set({ anything: true }));
});

test('firestore: writes to signals are denied — create, update and delete', { skip }, async () => {
  const env = await testEnv();
  const db = env.authenticatedContext('u1').firestore();
  await assertFails(db.collection('signals').doc('hmac-demo').set({ v: 8 }));
  await assertFails(db.collection('signals').doc('hmac-demo').update({ v: 8 }));
  await assertFails(db.collection('signals').doc('hmac-demo').delete());
  await assertFails(db.collection('signals').doc('forged-id').set({ v: 1 }));
});

test('firestore: only the single {col}/{id} level under signals is readable — deeper paths denied', { skip }, async () => {
  const env = await testEnv();
  const db = env.unauthenticatedContext().firestore();
  await assertFails(db.doc('signals/inner/sub/deep').get());
  await assertFails(db.doc('signals/inner/sub/deep').set({ v: 2 }));
});

// ---------------------------------------------------------------- storage ----

test('storage: shops/** images are publicly readable', { skip }, async () => {
  const env = await testEnv();
  const url = await env
    .unauthenticatedContext()
    .storage()
    .ref('shops/shop1/logo.png')
    .getDownloadURL();
  assert.match(url, /^http/, 'the public image resolves to a served URL');
});

test('storage: shops/** stays write-protected — upload and delete denied', { skip }, async () => {
  const env = await testEnv();
  const signedIn = env.authenticatedContext('u1').storage();
  await assertFails(signedIn.ref('shops/shop1/forged.png').put(new Uint8Array([1, 2, 3])));
  await assertFails(env.unauthenticatedContext().storage().ref('shops/shop1/logo.png').delete());
});

test('storage: private-payment-proofs/** denies read and write for everyone', { skip }, async () => {
  const env = await testEnv();
  const anon = env.unauthenticatedContext().storage();
  // the object exists (seeded with rules off) — the denial is the rules', not a 404
  await assertFails(anon.ref('private-payment-proofs/proof1.pdf').getDownloadURL());
  await assertFails(anon.ref('private-payment-proofs/proof2.pdf').put(new Uint8Array([1])));
  await assertFails(
    env.authenticatedContext('u1').storage().ref('private-payment-proofs/proof1.pdf').getDownloadURL(),
  );
});

test('storage: any path without a matching rule is default-denied', { skip }, async () => {
  const env = await testEnv();
  const db = env.unauthenticatedContext().storage();
  await assertFails(db.ref('secrets/creds.json').getDownloadURL());
  await assertFails(db.ref('secrets/creds.json').put(new Uint8Array([1])));
});
