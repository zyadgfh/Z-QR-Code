import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeChatMessages, nextChatSince } from '../client/src/lib/chatSync.mjs';

const message = (id, created_at) => ({ id, created_at, body: id });

test('chat sync re-reads the last millisecond and deduplicates equal timestamps', () => {
  const old = [message('a', 100), message('b', 200)];
  const incoming = [message('b', 200), message('c', 200), message('d', 201)];
  assert.equal(nextChatSince(0), 0);
  assert.equal(nextChatSince(200), 199);
  assert.deepEqual(mergeChatMessages(old, incoming, false).map((m) => m.id), ['a', 'b', 'c', 'd']);
});

test('a new chat session clears messages from the previous visit', () => {
  assert.deepEqual(mergeChatMessages([message('old', 3)], [message('new', 4)], true).map((m) => m.id), ['new']);
  assert.deepEqual(mergeChatMessages([message('old', 3)], [], true), []);
});

test('chat sync retains the newest 200 messages', () => {
  const incoming = Array.from({ length: 205 }, (_, index) => message(String(index), index));
  const result = mergeChatMessages([], incoming, false);
  assert.equal(result.length, 200);
  assert.equal(result[0].created_at, 5);
  assert.equal(result[199].created_at, 204);
});
