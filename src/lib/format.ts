const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;
const MARKDOWN = /[\\*_~`|>[\]#]/g;

export function timestamp(date: Date, style: 'R' | 'f' | 'F' = 'R'): string {
  return `<t:${Math.floor(date.getTime() / 1000)}:${style}>`;
}

export function duration(from: Date, to: Date): string {
  const elapsed = Math.max(0, to.getTime() - from.getTime());

  if (elapsed < MINUTE) {
    return 'less than a minute';
  }

  const totalMinutes = Math.floor(elapsed / MINUTE);
  const days = Math.floor(totalMinutes / (DAY / MINUTE));
  const hours = Math.floor((totalMinutes % (DAY / MINUTE)) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];

  if (days > 0) {
    parts.push(`${days}d`);
  }
  if (hours > 0) {
    parts.push(`${hours}h`);
  }
  if (minutes > 0) {
    parts.push(`${minutes}m`);
  }

  return parts.slice(0, 2).join(' ');
}

export function escapeName(value: string): string {
  return value
    .replace(HIDDEN, (character) =>
      character === '\u200C' || character === '\u200D' ? character : '',
    )
    .replace(MARKDOWN, '\\$&');
}

export function truncate(value: string, max: number): string {
  const limit = Math.max(0, Math.floor(max));
  const characters = Array.from(value);

  if (characters.length <= limit) {
    return value;
  }
  if (limit === 0) {
    return '';
  }
  if (limit === 1) {
    return '…';
  }

  return `${characters.slice(0, limit - 1).join('')}…`;
}

export function roleList(roles: readonly string[], max = 10): string {
  if (roles.length === 0) {
    return 'None';
  }

  const limit = Math.max(0, Math.floor(max));
  const shown = roles.slice(0, limit).map(escapeName);
  const remaining = roles.length - limit;

  if (remaining > 0) {
    shown.push(`+${remaining} more`);
  }

  return truncate(shown.join(', '), 1024);
}
