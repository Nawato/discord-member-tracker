import { describe, expect, it } from 'vitest';
import {
  diffBoost,
  diffName,
  diffProfile,
  diffRoles,
  diffScreening,
  diffTimeout,
} from '../src/lib/diff.js';

const now = new Date('2025-01-02T03:04:05.000Z');
const minute = 60_000;

describe('diffName', () => {
  it('should return null when unchanged', () => {
    expect(diffName(null, null)).toBeNull();
    expect(diffName('Alice', 'Alice')).toBeNull();
  });

  it('should report a changed name', () => {
    expect(diffName('Alice', 'Bob')).toEqual({ before: 'Alice', after: 'Bob' });
  });

  it('should report added and removed names', () => {
    expect(diffName(null, 'Alice')).toEqual({ before: null, after: 'Alice' });
    expect(diffName('Alice', null)).toEqual({ before: 'Alice', after: null });
  });
});

describe('diffRoles', () => {
  it('should return null when unchanged', () => {
    expect(diffRoles([], [])).toBeNull();
    expect(diffRoles(['A', 'B'], ['B', 'A'])).toBeNull();
  });

  it('should report additions and removals in input order', () => {
    expect(diffRoles(['A', 'B', 'C'], ['C', 'D', 'A', 'E'])).toEqual({
      added: ['D', 'E'],
      removed: ['B'],
    });
  });

  it('should report only additions', () => {
    expect(diffRoles([], ['A', 'B'])).toEqual({ added: ['A', 'B'], removed: [] });
  });

  it('should report only removals', () => {
    expect(diffRoles(['A', 'B'], [])).toEqual({ added: [], removed: ['A', 'B'] });
  });
});

describe('diffTimeout', () => {
  it('should return null when unchanged', () => {
    const until = now.getTime() + 10 * minute;

    expect(diffTimeout(null, null, now)).toBeNull();
    expect(diffTimeout(until, until, now)).toBeNull();
  });

  it('should mark a future timeout as applied', () => {
    const until = new Date(now.getTime() + 10 * minute);

    expect(diffTimeout(null, until.getTime(), now)).toEqual({ state: 'applied', until });
  });

  it('should mark a changed future timeout as applied', () => {
    const before = now.getTime() + 5 * minute;
    const after = new Date(now.getTime() + 15 * minute);

    expect(diffTimeout(before, after.getTime(), now)).toEqual({ state: 'applied', until: after });
  });

  it('should mark a cleared future timeout as removed', () => {
    const until = now.getTime() + 10 * minute;

    expect(diffTimeout(until, null, now)).toEqual({ state: 'removed', until: null });
  });

  it('should mark a past timeout as expired', () => {
    const until = now.getTime() - 10 * minute;

    expect(diffTimeout(until, null, now)).toEqual({ state: 'expired', until: null });
  });

  it('should mark a timeout ending now as expired', () => {
    expect(diffTimeout(now.getTime(), null, now)).toEqual({ state: 'expired', until: null });
  });
});

describe('diffBoost', () => {
  it('should return null when unchanged', () => {
    expect(diffBoost(null, null)).toBeNull();
    expect(diffBoost(now.getTime(), now.getTime())).toBeNull();
  });

  it('should mark a new boost as started', () => {
    expect(diffBoost(null, now.getTime())).toEqual({ state: 'started' });
  });

  it('should mark a cleared boost as ended', () => {
    expect(diffBoost(now.getTime(), null)).toEqual({ state: 'ended' });
  });

  it('should return null for a changed boost date', () => {
    expect(diffBoost(now.getTime(), now.getTime() + minute)).toBeNull();
  });
});

describe('diffScreening', () => {
  it('should mark completed screening', () => {
    expect(diffScreening(true, false)).toBe(true);
  });

  it('should return null otherwise', () => {
    expect(diffScreening(true, true)).toBeNull();
    expect(diffScreening(false, false)).toBeNull();
    expect(diffScreening(false, true)).toBeNull();
  });
});

describe('diffProfile', () => {
  it('should return no changes when unchanged', () => {
    expect(
      diffProfile({ username: 'alice', globalName: null }, { username: 'alice', globalName: null }),
    ).toEqual([]);
  });

  it('should report a username change', () => {
    expect(
      diffProfile(
        { username: 'alice', globalName: 'Alice' },
        { username: 'alice2', globalName: 'Alice' },
      ),
    ).toEqual([{ label: 'Username', before: 'alice', after: 'alice2' }]);
  });

  it('should report a display name change', () => {
    expect(
      diffProfile(
        { username: 'alice', globalName: null },
        { username: 'alice', globalName: 'Alice' },
      ),
    ).toEqual([{ label: 'Display name', before: null, after: 'Alice' }]);
  });

  it('should report both changes', () => {
    expect(
      diffProfile(
        { username: 'alice', globalName: 'Alice' },
        { username: 'alice2', globalName: null },
      ),
    ).toEqual([
      { label: 'Username', before: 'alice', after: 'alice2' },
      { label: 'Display name', before: 'Alice', after: null },
    ]);
  });
});
