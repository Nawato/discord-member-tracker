const banWindowMs = 15_000;

export function banKey(guildId: string, userId: string): string {
  return `${guildId}:${userId}`;
}

export function markBan(
  bans: Map<string, number>,
  guildId: string,
  userId: string,
  now = Date.now(),
): void {
  for (const [key, timestamp] of bans) {
    if (now - timestamp > banWindowMs) {
      bans.delete(key);
    }
  }

  bans.set(banKey(guildId, userId), now);
}

export function takeBan(
  bans: Map<string, number>,
  guildId: string,
  userId: string,
  now = Date.now(),
): boolean {
  const key = banKey(guildId, userId);
  const timestamp = bans.get(key);
  if (timestamp === undefined) {
    return false;
  }

  bans.delete(key);
  return now - timestamp <= banWindowMs;
}

export function clearBan(bans: Map<string, number>, guildId: string, userId: string): void {
  bans.delete(banKey(guildId, userId));
}
