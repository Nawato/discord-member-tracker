import type { DatabaseSync } from 'node:sqlite';
import { type Client, Events } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerEvents } from '../src/events/index.js';
import type { Logger } from '../src/lib/logger.js';
import { openTestDb } from './helpers/db.js';

describe('registerEvents', () => {
  let db: DatabaseSync;
  let client: Client;
  let on: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    db = openTestDb();
    on = vi.fn();
    client = { on } as unknown as Client;
  });

  afterEach(() => {
    db.close();
  });

  it('should attach handlers', () => {
    const logger = { error: vi.fn() } as unknown as Logger;

    registerEvents(client, db, logger);

    expect(on).toHaveBeenCalledTimes(3);
    expect(on).toHaveBeenCalledWith(Events.GuildMemberAdd, expect.any(Function));
    expect(on).toHaveBeenCalledWith(Events.GuildMemberRemove, expect.any(Function));
    expect(on).toHaveBeenCalledWith(Events.InteractionCreate, expect.any(Function));
  });
});
