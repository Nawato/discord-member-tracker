import { describe, expect, it } from 'vitest';
import { duration, escapeName, roleList, timestamp, truncate } from '../src/lib/format.js';

const base = new Date('2024-01-02T03:04:05.000Z');
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const later = (offset: number) => new Date(base.getTime() + offset);

describe('format', () => {
  it('should render relative timestamp', () => {
    expect(timestamp(base, 'R')).toBe('<t:1704164645:R>');
  });

  it('should render short timestamp', () => {
    expect(timestamp(base, 'f')).toBe('<t:1704164645:f>');
  });

  it('should render full timestamp', () => {
    expect(timestamp(base, 'F')).toBe('<t:1704164645:F>');
  });

  it('should default to relative timestamp', () => {
    expect(timestamp(base)).toBe('<t:1704164645:R>');
  });

  it('should render days and hours', () => {
    expect(duration(base, later(2 * day + 4 * hour + 12 * minute))).toBe('2d 4h');
  });

  it('should render hours and minutes', () => {
    expect(duration(base, later(3 * hour + 12 * minute))).toBe('3h 12m');
  });

  it('should render minutes', () => {
    expect(duration(base, later(45 * minute))).toBe('45m');
  });

  it('should omit zero units', () => {
    expect(duration(base, later(2 * day))).toBe('2d');
    expect(duration(base, later(3 * hour))).toBe('3h');
  });

  it('should render under a minute', () => {
    expect(duration(base, later(minute - 1))).toBe('less than a minute');
    expect(duration(base, base)).toBe('less than a minute');
  });

  it('should escape markdown', () => {
    expect(escapeName('*bold*')).toBe('\\*bold\\*');
    expect(escapeName('_under_')).toBe('\\_under\\_');
    expect(escapeName('~strike~')).toBe('\\~strike\\~');
    expect(escapeName('`code`')).toBe('\\`code\\`');
    expect(escapeName('a|b')).toBe('a\\|b');
    expect(escapeName('a>b')).toBe('a\\>b');
    expect(escapeName('[link](https://example.com)')).toBe('\\[link\\](https://example.com)');
    expect(escapeName('#tag')).toBe('\\#tag');
    expect(escapeName('a\\b')).toBe('a\\\\b');
  });

  it('should strip control characters and bidi overrides', () => {
    expect(escapeName('bad\nname')).toBe('badname');
    expect(escapeName('bad\tname')).toBe('badname');
    expect(escapeName('bad\u0085name')).toBe('badname');
    expect(escapeName('\u202ebad\u202cname')).toBe('badname');
    expect(escapeName('\u2066bad\u2069name')).toBe('badname');
    expect(escapeName('bad\u2028name')).toBe('badname');
  });

  it('should keep zero-width joiners', () => {
    expect(escapeName('a\u200Db')).toBe('a\u200Db');
    expect(escapeName('a\u200Cb')).toBe('a\u200Cb');
    expect(escapeName('\u2066a\u200Db\u2069')).toBe('a\u200Db');
  });

  it('should escape markdown after stripping controls', () => {
    expect(escapeName('bad\n*name*')).toBe('bad\\*name\\*');
    expect(escapeName('bad\t_name_')).toBe('bad\\_name\\_');
    expect(escapeName('\u202a*role*\u202c')).toBe('\\*role\\*');
  });

  it('should leave plain names unchanged', () => {
    expect(escapeName('Alice')).toBe('Alice');
  });

  it('should truncate long text', () => {
    expect(truncate('hello world', 8)).toBe('hello w…');
    expect(truncate('hello', 1)).toBe('…');
    expect(truncate('hello', 0)).toBe('');
  });

  it('should leave short text unchanged', () => {
    expect(truncate('short', 10)).toBe('short');
  });

  it('should not split characters when truncating', () => {
    expect(truncate('a😀b', 2)).toBe('a…');
  });

  it('should return none for no roles', () => {
    expect(roleList([])).toBe('None');
  });

  it('should list roles', () => {
    expect(roleList(['Member', 'Moderator'])).toBe('Member, Moderator');
  });

  it('should cap roles', () => {
    const roles = Array.from({ length: 12 }, (_, index) => `Role ${index + 1}`);

    expect(roleList(roles)).toBe(
      'Role 1, Role 2, Role 3, Role 4, Role 5, Role 6, Role 7, Role 8, Role 9, Role 10, +2 more',
    );
    expect(roleList(roles, 2)).toBe('Role 1, Role 2, +10 more');
  });

  it('should truncate long role list', () => {
    const roles = Array.from({ length: 11 }, () => 'x'.repeat(120));
    const value = roleList(roles);

    expect(value.length).toBeLessThanOrEqual(1024);
    expect(value.endsWith('…')).toBe(true);
  });

  it('should escape roles', () => {
    expect(roleList(['*Admin*', '_Mod_'])).toBe('\\*Admin\\*, \\_Mod\\_');
  });
});
