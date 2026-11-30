export function mergeChatMessages<T extends { id: string; created_at: number }>(
  current: T[], incoming: T[], sessionChanged: boolean, limit?: number,
): T[];
export function nextChatSince(lastTimestamp: number): number;
