export type NameChange = { before: string | null; after: string | null };
export type ProfileChange = {
  label: 'Username' | 'Display name';
  before: string | null;
  after: string | null;
};
export type RoleChange = { added: string[]; removed: string[] };
export type TimeoutChange = { state: 'applied' | 'removed' | 'expired'; until: Date | null };
export type BoostChange = { state: 'started' | 'ended' };

export function diffName(before: string | null, after: string | null): NameChange | null {
  if (before === after) {
    return null;
  }

  return { before, after };
}

export function diffRoles(before: readonly string[], after: readonly string[]): RoleChange | null {
  const beforeSet = new Set(before);
  const afterSet = new Set(after);
  const added = after.filter((role) => !beforeSet.has(role));
  const removed = before.filter((role) => !afterSet.has(role));

  if (added.length === 0 && removed.length === 0) {
    return null;
  }

  return { added, removed };
}

export function diffTimeout(
  before: number | null,
  after: number | null,
  now = new Date(),
): TimeoutChange | null {
  if (before === after) {
    return null;
  }

  if (after !== null) {
    return { state: 'applied', until: new Date(after) };
  }

  if (before !== null && before <= now.getTime()) {
    return { state: 'expired', until: null };
  }

  return { state: 'removed', until: null };
}

export function diffBoost(before: number | null, after: number | null): BoostChange | null {
  if (before === null && after !== null) {
    return { state: 'started' };
  }
  if (before !== null && after === null) {
    return { state: 'ended' };
  }

  return null;
}

export function diffScreening(before: boolean, after: boolean): boolean | null {
  return before && !after ? true : null;
}

export function diffProfile(
  before: { username: string; globalName: string | null },
  after: { username: string; globalName: string | null },
): ProfileChange[] {
  const changes: ProfileChange[] = [];

  if (before.username !== after.username) {
    changes.push({ label: 'Username', before: before.username, after: after.username });
  }

  if (before.globalName !== after.globalName) {
    changes.push({ label: 'Display name', before: before.globalName, after: after.globalName });
  }

  return changes;
}
