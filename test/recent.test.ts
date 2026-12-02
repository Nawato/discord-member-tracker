import { describe, expect, it } from 'vitest';
import { banKey, clearBan, markBan, takeBan } from '../src/lib/recent.js';

describe('recent bans', () => {
  it('should build guild and user key', () => {
    expect(banKey('guild-1', 'user-1')).toBe('guild-1:user-1');
  });

  it('should mark and take ban', () => {
    const bans = new Map<string, number>();

    markBan(bans, 'guild-1', 'user-1', 1_000);

    expect(bans.get(banKey('guild-1', 'user-1'))).toBe(1_000);
    expect(takeBan(bans, 'guild-1', 'user-1', 1_000)).toBe(true);
    expect(bans.size).toBe(0);
  });

  it('should ignore missing ban', () => {
    const bans = new Map<string, number>();

    expect(takeBan(bans, 'guild-1', 'user-1', 1_000)).toBe(false);
  });

  it('should consume stale ban', () => {
    const bans = new Map([[banKey('guild-1', 'user-1'), 1_000]]);

    expect(takeBan(bans, 'guild-1', 'user-1', 16_001)).toBe(false);
    expect(bans.size).toBe(0);
  });

  it('should prune stale entries on mark', () => {
    const bans = new Map([[banKey('guild-1', 'user-1'), 1_000]]);

    markBan(bans, 'guild-2', 'user-2', 16_001);

    expect(bans.has(banKey('guild-1', 'user-1'))).toBe(false);
    expect(bans.get(banKey('guild-2', 'user-2'))).toBe(16_001);
  });

  it('should isolate guilds', () => {
    const bans = new Map<string, number>();
    markBan(bans, 'guild-1', 'user-1', 1_000);

    expect(takeBan(bans, 'guild-2', 'user-1', 1_000)).toBe(false);
    expect(bans.has(banKey('guild-1', 'user-1'))).toBe(true);
    expect(takeBan(bans, 'guild-1', 'user-1', 1_000)).toBe(true);
  });

  it('should clear ban', () => {
    const bans = new Map([[banKey('guild-1', 'user-1'), 1_000]]);

    clearBan(bans, 'guild-1', 'user-1');

    expect(bans.size).toBe(0);
  });

  it('should clear only matching guild', () => {
    const bans = new Map([
      [banKey('guild-1', 'user-1'), 1_000],
      [banKey('guild-2', 'user-1'), 1_000],
    ]);

    clearBan(bans, 'guild-1', 'user-1');

    expect(bans.has(banKey('guild-1', 'user-1'))).toBe(false);
    expect(bans.has(banKey('guild-2', 'user-1'))).toBe(true);
  });
});
