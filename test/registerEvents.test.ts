import type { DatabaseSync } from 'node:sqlite';
import { type Client, Collection, Events, type Guild, type GuildMember } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSettingsRepo } from '../src/db/repositories/settings.js';
import { registerEvents } from '../src/events/index.js';
import type { Logger } from '../src/lib/logger.js';
import { openTestDb } from './helpers/db.js';

type HandlerMock = ReturnType<typeof vi.fn>;

function handler(mock: HandlerMock, event: string): (...args: unknown[]) => unknown {
  const call = mock.mock.calls.find(([name]) => name === event);
  if (!call) {
    throw new Error(`Missing handler: ${event}`);
  }
  return call[1] as (...args: unknown[]) => unknown;
}

function fakeGuild(id: string, options: { failFetch?: boolean } = {}) {
  const invitesFetch = vi.fn(async () => {
    if (options.failFetch) {
      throw new Error('missing access');
    }
    return new Collection();
  });
  const membersFetch = vi.fn(async () => new Collection<string, GuildMember>());
  const guild = {
    id,
    name: `Guild ${id}`,
    memberCount: 0,
    invites: { fetch: invitesFetch },
    members: {
      me: {
        permissions: { has: () => true },
      },
      fetch: membersFetch,
      cache: new Collection<string, GuildMember>(),
    },
  } as unknown as Guild;

  return { guild, invitesFetch };
}

function fakeClient(on: HandlerMock, once: HandlerMock, guilds: Guild[] = []): Client {
  const cache = new Collection<string, Guild>();
  for (const guild of guilds) {
    cache.set(guild.id, guild);
  }
  return { on, once, guilds: { cache } } as unknown as Client;
}

describe('registerEvents', () => {
  let db: DatabaseSync;
  let client: Client;
  let on: HandlerMock;
  let once: HandlerMock;

  beforeEach(() => {
    db = openTestDb();
    on = vi.fn();
    once = vi.fn();
    client = { on, once } as unknown as Client;
  });

  afterEach(() => {
    db.close();
  });

  it('should attach handlers', () => {
    const logger = { error: vi.fn() } as unknown as Logger;

    registerEvents(client, db, logger, 5000);

    expect(on).toHaveBeenCalledTimes(9);
    expect(once).toHaveBeenCalledTimes(1);
    expect(on).toHaveBeenCalledWith(Events.GuildMemberAdd, expect.any(Function));
    expect(on).toHaveBeenCalledWith(Events.GuildMemberRemove, expect.any(Function));
    expect(on).toHaveBeenCalledWith(Events.GuildBanAdd, expect.any(Function));
    expect(on).toHaveBeenCalledWith(Events.GuildBanRemove, expect.any(Function));
    expect(on).toHaveBeenCalledWith(Events.GuildMemberUpdate, expect.any(Function));
    expect(on).toHaveBeenCalledWith(Events.UserUpdate, expect.any(Function));
    expect(on).toHaveBeenCalledWith(Events.InteractionCreate, expect.any(Function));
    expect(on).toHaveBeenCalledWith(Events.InviteCreate, expect.any(Function));
    expect(on).toHaveBeenCalledWith(Events.InviteDelete, expect.any(Function));
    expect(once).toHaveBeenCalledWith(Events.ClientReady, expect.any(Function));
  });

  it('should sync invites for enabled guilds', async () => {
    const settings = createSettingsRepo(db);
    const noChannel = fakeGuild('guild-1');
    const invitesOff = fakeGuild('guild-2');
    const disabled = fakeGuild('guild-3');
    const included = fakeGuild('guild-4');

    settings.setChannel(invitesOff.guild.id, 'channel-1');
    settings.setCategory(invitesOff.guild.id, 'invites', false);

    settings.setChannel(disabled.guild.id, 'channel-1');
    settings.setEnabled(disabled.guild.id, false);

    settings.setChannel(included.guild.id, 'channel-1');

    client = fakeClient(on, once, [
      noChannel.guild,
      invitesOff.guild,
      disabled.guild,
      included.guild,
    ]);
    const logger = { error: vi.fn(), warn: vi.fn() } as unknown as Logger;

    registerEvents(client, db, logger, 5000);
    handler(once, Events.ClientReady)();

    await vi.waitFor(() => expect(included.invitesFetch).toHaveBeenCalledTimes(1));
    expect(noChannel.invitesFetch).not.toHaveBeenCalled();
    expect(invitesOff.invitesFetch).not.toHaveBeenCalled();
    expect(disabled.invitesFetch).not.toHaveBeenCalled();
  });

  it('should log invite sync failure', async () => {
    const settings = createSettingsRepo(db);
    const { guild, invitesFetch } = fakeGuild('guild-1', { failFetch: true });
    settings.setChannel(guild.id, 'channel-1');
    const logger = { error: vi.fn(), warn: vi.fn() } as unknown as Logger;

    client = fakeClient(on, once, [guild]);
    registerEvents(client, db, logger, 5000);
    handler(once, Events.ClientReady)();

    await vi.waitFor(() =>
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ err: expect.any(Error), guildId: guild.id }),
        'Failed to fetch guild invites',
      ),
    );
    expect(invitesFetch).toHaveBeenCalledTimes(1);
  });
});
