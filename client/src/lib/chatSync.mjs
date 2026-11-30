/** Merge chat updates without duplicating messages, retaining only the newest window. */
export function mergeChatMessages(current, incoming, sessionChanged, limit = 200) {
  const unique = new Map();
  for (const message of sessionChanged ? [] : current) unique.set(message.id, message);
  for (const message of incoming) unique.set(message.id, message);
  return [...unique.values()]
    .sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id))
    .slice(-limit);
}

/** Re-read the last millisecond so messages with equal timestamps are not missed. */
export function nextChatSince(lastTimestamp) {
  return Math.max(0, lastTimestamp - 1);
}
