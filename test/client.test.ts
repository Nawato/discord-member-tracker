import { GatewayIntentBits, Partials } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { createClient } from '../src/client.js';

describe('client', () => {
  it('should enable guild intents', () => {
    const client = createClient();

    expect(client.options.intents.has(GatewayIntentBits.Guilds)).toBe(true);
    expect(client.options.intents.has(GatewayIntentBits.GuildMembers)).toBe(true);
  });

  it('should enable moderation and disable invite intents', () => {
    const client = createClient();

    expect(client.options.intents.has(GatewayIntentBits.GuildModeration)).toBe(true);
    expect(client.options.intents.has(GatewayIntentBits.GuildInvites)).toBe(false);
  });

  it('should disable presence and message content intents', () => {
    const client = createClient();

    expect(client.options.intents.has(GatewayIntentBits.GuildPresences)).toBe(false);
    expect(client.options.intents.has(GatewayIntentBits.MessageContent)).toBe(false);
  });

  it('should include guild member partial', () => {
    const client = createClient();

    expect(client.options.partials).toContain(Partials.GuildMember);
  });
});
