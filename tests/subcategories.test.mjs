// Sub-categories: one level only, as the menu service actually enforces it.
// Covers creation under a parent, the refusals, re-parenting, the cascade delete,
// and the order the customer menu receives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const cat = (base, t, body) => api(base, '/api/shop/categories', { token: t, method: 'POST', body });

test('a sub-category is accepted under a root, numbered after its siblings', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const root = await cat(base, t, { name: 'مشروبات' });
  assert.equal(root.status, 201);
  assert.equal(root.json.parent_id, null);

  const hot = await cat(base, t, { name: 'ساخن', parent_id: root.json.id });
  assert.equal(hot.status, 201);
  assert.equal(hot.json.parent_id, root.json.id);

  const cold = await cat(base, t, { name: 'بارد', parent_id: root.json.id });
  assert.equal(cold.status, 201);
  assert.equal(cold.json.parent_id, root.json.id);
  assert.ok(cold.json.sort_order > hot.json.sort_order, 'siblings are numbered in creation order');
});

test('two levels is the limit: a child of a child, and a category as its own parent, are refused', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const root = await cat(base, t, { name: 'مشروبات' });
  const child = await cat(base, t, { name: 'ساخن', parent_id: root.json.id });

  const grandchild = await cat(base, t, { name: 'إسبريسو', parent_id: child.json.id });
  assert.equal(grandchild.status, 400);
  assert.equal(grandchild.json.error.code, 'INVALID_PARENT');

  const self = await api(base, `/api/shop/categories/${child.json.id}`, {
    token: t,
    method: 'PUT',
    body: { name: 'ساخن', parent_id: child.json.id },
  });
  assert.equal(self.status, 400);
  assert.equal(self.json.error.code, 'INVALID_PARENT');

  const missing = await cat(base, t, { name: 'يتيم', parent_id: 'cat_nope' });
  assert.equal(missing.status, 404);
});

test('re-parenting: a child can move to the top, a parent with children cannot become a child', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const root = await cat(base, t, { name: 'مشروبات' });
  const other = await cat(base, t, { name: 'حلويات' });
  const child = await cat(base, t, { name: 'ساخن', parent_id: root.json.id });

  const promoted = await api(base, `/api/shop/categories/${child.json.id}`, { token: t, method: 'PUT', body: { name: 'ساخن', parent_id: null } });
  assert.equal(promoted.status, 200);
  assert.equal(promoted.json.parent_id, null, 'a child can be promoted to a root');

  const back = await api(base, `/api/shop/categories/${child.json.id}`, { token: t, method: 'PUT', body: { name: 'ساخن', parent_id: other.json.id } });
  assert.equal(back.status, 200);
  assert.equal(back.json.parent_id, other.json.id, 'and moved under another root');

  // «حلويات» بقت أب لطفل، فمينفعش تتحول لطفل عند «مشروبات»
  const demoted = await api(base, `/api/shop/categories/${other.json.id}`, { token: t, method: 'PUT', body: { name: 'حلويات', parent_id: root.json.id } });
  assert.equal(demoted.status, 400);
  assert.equal(demoted.json.error.code, 'INVALID_PARENT');

  const rename = await api(base, `/api/shop/categories/${other.json.id}`, { token: t, method: 'PUT', body: { name: 'حلويات الشرق' } });
  assert.equal(rename.status, 200);
  assert.equal(rename.json.parent_id, null, 'a rename leaves a root a root');
});

test('deleting a parent takes its children and their dishes with it', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const root = await cat(base, t, { name: 'موسمي' });
  const child = await cat(base, t, { name: 'رمضان', parent_id: root.json.id });
  const dish = await api(base, '/api/shop/items', {
    token: t,
    method: 'POST',
    body: { name: 'قطايف', price: 40, category_id: child.json.id },
  });
  assert.equal(dish.status, 201);

  const before = await api(base, '/api/shop/pos/menu', { token: t });
  assert.ok(before.json.categories.some((c) => c.id === child.json.id));
  assert.ok(before.json.items.some((i) => i.id === dish.json.id));

  const gone = await api(base, `/api/shop/categories/${root.json.id}`, { token: t, method: 'DELETE' });
  assert.equal(gone.status, 200);

  const after = await api(base, '/api/shop/pos/menu', { token: t });
  assert.ok(!after.json.categories.some((c) => c.id === root.json.id));
  assert.ok(!after.json.categories.some((c) => c.id === child.json.id), 'the child goes with the parent');
  assert.ok(!after.json.items.some((i) => i.id === dish.json.id), 'and so does the dish inside it');
});

test('the customer menu receives children with their parent and the creation order', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const root = await cat(base, t, { name: 'مشروبات' });
  const hot = await cat(base, t, { name: 'ساخن', parent_id: root.json.id });
  const cold = await cat(base, t, { name: 'بارد', parent_id: root.json.id });
  await api(base, '/api/shop/items', { token: t, method: 'POST', body: { name: 'شاي كرك', price: 18, category_id: hot.json.id } });

  const pub = await api(base, `/api/public/shops/nile-cafe/menu`);
  assert.equal(pub.status, 200);
  const cats = pub.json.categories;
  const mine = cats.filter((c) => [root.json.id, hot.json.id, cold.json.id].includes(c.id));
  assert.equal(mine.length, 3, 'all three reach the customer menu');

  const hotIdx = cats.findIndex((c) => c.id === hot.json.id);
  const coldIdx = cats.findIndex((c) => c.id === cold.json.id);
  assert.ok(hotIdx < coldIdx, 'children keep the order they were created in');
  assert.equal(cats[hotIdx].parent_id, root.json.id, 'the customer side can tell which root they belong to');

  const dish = pub.json.items.find((i) => i.name === 'شاي كرك');
  assert.ok(dish, 'a dish inside a sub-category reaches the customer menu');
  assert.equal(dish.category_id, hot.json.id);
});

test('category update is partial: name optional, and an empty body changes nothing', async () => {
  const { base } = await startServer();
  const t = await login(base, NILE_OWNER.email, NILE_OWNER.password);

  const root = await cat(base, t, { name: 'مشروبات' });
  const child = await cat(base, t, { name: 'ساخن' });

  // من غير اسم خالص: الأب بس هو اللي بيتغيّر
  const moved = await api(base, `/api/shop/categories/${child.json.id}`, { token: t, method: 'PUT', body: { parent_id: root.json.id } });
  assert.equal(moved.status, 200);
  assert.equal(moved.json.parent_id, root.json.id);
  assert.equal(moved.json.name, 'ساخن', 'the name is untouched when it is not sent');

  const renamed = await api(base, `/api/shop/categories/${child.json.id}`, { token: t, method: 'PUT', body: { name: 'ساخن جدًا' } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.json.name, 'ساخن جدًا');
  assert.equal(renamed.json.parent_id, root.json.id, 'and the parent is untouched when it is not sent');

  const noop = await api(base, `/api/shop/categories/${child.json.id}`, { token: t, method: 'PUT', body: {} });
  assert.equal(noop.status, 200);
  assert.equal(noop.json.name, 'ساخن جدًا');
  assert.equal(noop.json.parent_id, root.json.id);

  // الإنشاء لسه بيطلب الاسم
  const nameless = await cat(base, t, { parent_id: root.json.id });
  assert.equal(nameless.status, 400);
  assert.equal(nameless.json.error.code, 'INVALID_NAME');
});
