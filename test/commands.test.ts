import {
  ApplicationCommandOptionType,
  ChannelType,
  type ChatInputCommandInteraction,
  EmbedBuilder,
  type Guild,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import { describe, expect, it, type Mock, vi } from 'vitest';
import { type Command, type CommandDeps, commands, runCommand } from '../src/commands/index.js';
import type { EventRepo } from '../src/db/repositories/events.js';
import type { MemberRepo } from '../src/db/repositories/members.js';
import type { Category, GuildSettings, SettingsRepo } from '../src/db/repositories/settings.js';
import { handleInteraction } from '../src/events/interactionCreate.js';
import type { Logger } from '../src/lib/logger.js';

const guildId = 'guild-1';
const channelId = 'channel-9';

const defaults: GuildSettings = {
  guildId,
  logChannelId: null,
  enabled: true,
  logBots: false,
  logJoins: true,
  logLeaves: true,
  logProfile: true,
  logRoles: true,
  logModeration: true,
  logInvites: true,
  logBoosts: true,
  retentionDays: 90,
};

const categoryFields = {
  joins: 'logJoins',
  leaves: 'logLeaves',
  profile: 'logProfile',
  roles: 'logRoles',
  moderation: 'logModeration',
  invites: 'logInvites',
  boosts: 'logBoosts',
} as const satisfies Record<Category, keyof GuildSettings>;

type FakeSettings = {
  repo: SettingsRepo;
  state: GuildSettings;
  get: Mock<SettingsRepo['get']>;
  setChannel: Mock<SettingsRepo['setChannel']>;
  setEnabled: Mock<SettingsRepo['setEnabled']>;
  setBots: Mock<SettingsRepo['setBots']>;
  setCategory: Mock<SettingsRepo['setCategory']>;
  setRetention: Mock<SettingsRepo['setRetention']>;
};

function fakeSettings(overrides: Partial<GuildSettings> = {}): FakeSettings {
  const state: GuildSettings = { ...defaults, ...overrides };
  const get = vi.fn<SettingsRepo['get']>(() => ({ ...state }));
  const setChannel = vi.fn<SettingsRepo['setChannel']>((_id, value) => {
    state.logChannelId = value;
  });
  const setEnabled = vi.fn<SettingsRepo['setEnabled']>((_id, value) => {
    state.enabled = value;
  });
  const setBots = vi.fn<SettingsRepo['setBots']>((_id, value) => {
    state.logBots = value;
  });
  const setCategory = vi.fn<SettingsRepo['setCategory']>((_id, category, value) => {
    state[categoryFields[category]] = value;
  });
  const setRetention = vi.fn<SettingsRepo['setRetention']>((_id, value) => {
    state.retentionDays = value;
  });

  return {
    repo: {
      get,
      setChannel,
      setEnabled,
      setBots,
      setCategory,
      setRetention,
    } as unknown as SettingsRepo,
    state,
    get,
    setChannel,
    setEnabled,
    setBots,
    setCategory,
    setRetention,
  };
}

function fakeLogger(): { logger: Logger; error: Mock } {
  const error = vi.fn();
  return { logger: { error, info: vi.fn() } as unknown as Logger, error };
}

function fakeMembers(): MemberRepo {
  return {
    upsert: vi.fn(),
    updateProfile: vi.fn(),
    ensure: vi.fn(),
    delete: vi.fn(),
    purgeLeftBefore: vi.fn(() => 0),
    get: vi.fn(() => undefined),
  };
}

function fakeEvents(): EventRepo {
  return {
    add: vi.fn(),
    list: vi.fn(() => []),
    count: vi.fn(() => 0),
    purgeBefore: vi.fn(() => 0),
    purgeUser: vi.fn(),
    purgeActor: vi.fn(() => 0),
  };
}

function buildDeps(overrides: Partial<CommandDeps> = {}): CommandDeps {
  return {
    settings: fakeSettings().repo,
    members: fakeMembers(),
    events: fakeEvents(),
    logger: fakeLogger().logger,
    checkChannel: vi.fn<CommandDeps['checkChannel']>().mockResolvedValue({ ok: true }),
    send: vi.fn<CommandDeps['send']>().mockResolvedValue(undefined),
    ...overrides,
  };
}

type GuildOptions = {
  canViewAudit?: boolean | null;
  canManageGuild?: boolean;
};

function fakeGuild({ canViewAudit = true, canManageGuild = true }: GuildOptions = {}): Guild {
  return {
    id: guildId,
    name: 'Test Guild',
    roles: { everyone: { id: guildId } },
    members: {
      me:
        canViewAudit === null
          ? null
          : {
              permissions: {
                has: (flag: bigint) =>
                  flag === PermissionFlagsBits.ManageGuild ? canManageGuild : canViewAudit,
              },
            },
    },
  } as unknown as Guild;
}

type FakeChannel = {
  id: string;
  permissionsFor(role: unknown): { has(flag: bigint): boolean } | null;
};

function fakeChannel(viewable: boolean | null = false): FakeChannel {
  return {
    id: channelId,
    permissionsFor: () => (viewable === null ? null : { has: () => viewable }),
  };
}

type ReplyPayload = {
  content?: string;
  embeds?: EmbedBuilder[];
  flags?: number;
};

type EditPayload = string | ReplyPayload;

type InteractionInput = {
  commandName?: string;
  subcommand?: string;
  guild?: Guild | null;
  strings?: Record<string, string>;
  booleans?: Record<string, boolean>;
  integers?: Record<string, number>;
  channels?: Record<string, FakeChannel>;
  users?: Record<string, { id: string }>;
  permissions?: readonly bigint[] | null;
  command?: boolean;
  replied?: boolean;
  deferred?: boolean;
};

function fakeInteraction(input: InteractionInput = {}) {
  const replies: ReplyPayload[] = [];
  const edits: EditPayload[] = [];
  const deferrals: ReplyPayload[] = [];
  const guild = input.guild === undefined ? fakeGuild() : input.guild;
  const permissions =
    input.permissions === undefined ? [PermissionFlagsBits.ManageGuild] : input.permissions;
  let replied = input.replied ?? false;
  let deferred = input.deferred ?? false;

  const interaction = {
    commandName: input.commandName ?? '',
    guild,
    guildId: guild?.id ?? null,
    get replied() {
      return replied;
    },
    get deferred() {
      return deferred;
    },
    memberPermissions:
      permissions === null ? null : { has: (flag: bigint) => permissions.includes(flag) },
    isChatInputCommand: () => input.command ?? true,
    options: {
      getSubcommand: () => input.subcommand,
      getString: (name: string) => input.strings?.[name] ?? null,
      getBoolean: (name: string) => input.booleans?.[name] ?? null,
      getInteger: (name: string) => input.integers?.[name] ?? null,
      getChannel: (name: string) => input.channels?.[name] ?? null,
      getUser: (name: string) => input.users?.[name] ?? null,
    },
    reply: vi.fn(async (payload: ReplyPayload) => {
      replies.push(payload);
      replied = true;
    }),
    deferReply: vi.fn(async (payload: ReplyPayload) => {
      deferrals.push(payload);
      deferred = true;
    }),
    editReply: vi.fn(async (payload: EditPayload) => {
      edits.push(payload);
      replied = true;
    }),
  } as unknown as ChatInputCommandInteraction;

  return { interaction, replies, edits, deferrals, guild };
}

function command(name: string): Command {
  const found = commands.find((entry) => entry.data.name === name);
  if (!found) {
    throw new Error(`Missing command: ${name}`);
  }
  return found;
}

function fieldNames(replies: ReplyPayload[]): string[] {
  return replies[0]?.embeds?.[0]?.data.fields?.map((field) => field.name) ?? [];
}

function fieldValue(replies: ReplyPayload[], name: string): string | undefined {
  const fields = replies[0]?.embeds?.[0]?.data.fields ?? [];
  return fields.find((field) => field.name === name)?.value;
}

describe('commands', () => {
  it('should define names', () => {
    expect(commands.map((entry) => entry.data.name)).toEqual(['logchannel', 'settings', 'member']);
  });

  it('should define logchannel subcommands', () => {
    const json = command('logchannel').data.toJSON();
    expect(json.options?.map((option) => option.name)).toEqual(['set', 'disable', 'test']);
  });

  it('should restrict the channel option', () => {
    const json = command('logchannel').data.toJSON();
    const set = json.options?.find((option) => option.name === 'set');
    if (!set || set.type !== ApplicationCommandOptionType.Subcommand) {
      throw new Error('Missing set subcommand');
    }

    const channel = set.options?.find((option) => option.name === 'channel');
    if (!channel || channel.type !== ApplicationCommandOptionType.Channel) {
      throw new Error('Missing channel option');
    }

    expect(channel.channel_types).toEqual([ChannelType.GuildText, ChannelType.GuildAnnouncement]);
  });

  it('should define settings subcommands', () => {
    const json = command('settings').data.toJSON();
    expect(json.options?.map((option) => option.name)).toEqual([
      'view',
      'toggle',
      'bots',
      'enabled',
      'retention',
    ]);
  });

  it('should bound retention days', () => {
    const json = command('settings').data.toJSON();
    const retention = json.options?.find((option) => option.name === 'retention');
    if (!retention || retention.type !== ApplicationCommandOptionType.Subcommand) {
      throw new Error('Missing retention subcommand');
    }

    const days = retention.options?.find((option) => option.name === 'days');
    if (!days || days.type !== ApplicationCommandOptionType.Integer) {
      throw new Error('Missing days option');
    }

    expect(days.min_value).toBe(0);
    expect(days.max_value).toBe(365);
    expect(days.required).toBe(true);
  });

  it('should define member subcommands', () => {
    const json = command('member').data.toJSON();
    expect(json.options?.map((option) => option.name)).toEqual(['info', 'history', 'forget']);
  });

  it('should define member options', () => {
    const json = command('member').data.toJSON();
    const info = json.options?.find((option) => option.name === 'info');
    if (!info || info.type !== ApplicationCommandOptionType.Subcommand) {
      throw new Error('Missing info subcommand');
    }

    const infoUser = info.options?.find((option) => option.name === 'user');
    if (!infoUser || infoUser.type !== ApplicationCommandOptionType.User) {
      throw new Error('Missing info user option');
    }
    expect(infoUser.required).toBe(true);

    const history = json.options?.find((option) => option.name === 'history');
    if (!history || history.type !== ApplicationCommandOptionType.Subcommand) {
      throw new Error('Missing history subcommand');
    }

    const historyUser = history.options?.find((option) => option.name === 'user');
    if (!historyUser || historyUser.type !== ApplicationCommandOptionType.User) {
      throw new Error('Missing history user option');
    }
    expect(historyUser.required).toBe(true);

    const page = history.options?.find((option) => option.name === 'page');
    if (!page || page.type !== ApplicationCommandOptionType.Integer) {
      throw new Error('Missing page option');
    }
    expect(page.min_value).toBe(1);
    expect(page.required).toBe(false);

    const forget = json.options?.find((option) => option.name === 'forget');
    if (!forget || forget.type !== ApplicationCommandOptionType.Subcommand) {
      throw new Error('Missing forget subcommand');
    }

    const forgetUser = forget.options?.find((option) => option.name === 'user');
    if (!forgetUser || forgetUser.type !== ApplicationCommandOptionType.User) {
      throw new Error('Missing forget user option');
    }
    expect(forgetUser.required).toBe(true);
  });

  it('should erase member data', async () => {
    const members = fakeMembers();
    const events = fakeEvents();
    const { interaction, replies } = fakeInteraction({
      commandName: 'member',
      subcommand: 'forget',
      users: { user: { id: 'user-1' } },
    });

    await runCommand(interaction, buildDeps({ members, events }));

    expect(events.purgeUser).toHaveBeenCalledWith(guildId, 'user-1');
    expect(members.delete).toHaveBeenCalledWith(guildId, 'user-1');
    expect(replies).toEqual([{ content: 'Member data erased.', flags: MessageFlags.Ephemeral }]);
  });

  it('should define category choices', () => {
    const json = command('settings').data.toJSON();
    const toggle = json.options?.find((option) => option.name === 'toggle');
    if (!toggle || toggle.type !== ApplicationCommandOptionType.Subcommand) {
      throw new Error('Missing toggle subcommand');
    }

    const category = toggle.options?.find((option) => option.name === 'category');
    if (!category || category.type !== ApplicationCommandOptionType.String) {
      throw new Error('Missing category option');
    }

    expect(category.choices?.map((choice) => choice.value)).toEqual([
      'joins',
      'leaves',
      'profile',
      'roles',
      'moderation',
      'invites',
      'boosts',
    ]);
  });

  it('should set ManageGuild default permissions', () => {
    for (const entry of commands) {
      expect(entry.data.toJSON().default_member_permissions).toBe(
        PermissionFlagsBits.ManageGuild.toString(),
      );
    }
  });

  it('should be guild-only', () => {
    for (const entry of commands) {
      expect(entry.data.toJSON().contexts).toEqual([InteractionContextType.Guild]);
    }
  });

  it('should require ManageGuild', async () => {
    const settings = fakeSettings();
    const { interaction, replies } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'view',
      permissions: [],
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.get).not.toHaveBeenCalled();
    expect(replies).toEqual([
      { content: 'You need Manage Guild to use this command.', flags: MessageFlags.Ephemeral },
    ]);
  });

  it('should refuse guild-null commands', async () => {
    const cases = [
      ['logchannel', 'disable'],
      ['settings', 'view'],
      ['member', 'info'],
    ] as const;

    for (const [commandName, subcommand] of cases) {
      const { interaction, replies } = fakeInteraction({ commandName, subcommand, guild: null });

      await runCommand(interaction, buildDeps());

      expect(replies).toEqual([
        { content: 'This command can only be used in a server.', flags: MessageFlags.Ephemeral },
      ]);
    }
  });
});

describe('settings', () => {
  it('should toggle category', async () => {
    const settings = fakeSettings();
    const { interaction, replies } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'toggle',
      strings: { category: 'joins' },
      booleans: { enabled: false },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setCategory).toHaveBeenCalledWith(guildId, 'joins', false);
    expect(replies).toEqual([
      { content: 'Joins logging disabled.', flags: MessageFlags.Ephemeral },
    ]);
  });

  it('should toggle moderation', async () => {
    const settings = fakeSettings();
    const { interaction, replies } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'toggle',
      strings: { category: 'moderation' },
      booleans: { enabled: false },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setCategory).toHaveBeenCalledWith(guildId, 'moderation', false);
    expect(replies).toEqual([
      { content: 'Moderation logging disabled.', flags: MessageFlags.Ephemeral },
    ]);
  });

  it('should toggle invites', async () => {
    const settings = fakeSettings();
    const { interaction, replies } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'toggle',
      strings: { category: 'invites' },
      booleans: { enabled: false },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setCategory).toHaveBeenCalledWith(guildId, 'invites', false);
    expect(replies).toEqual([
      { content: 'Invites logging disabled.', flags: MessageFlags.Ephemeral },
    ]);
  });

  it('should toggle boosts', async () => {
    const settings = fakeSettings();
    const { interaction, replies } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'toggle',
      strings: { category: 'boosts' },
      booleans: { enabled: false },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setCategory).toHaveBeenCalledWith(guildId, 'boosts', false);
    expect(replies).toEqual([
      { content: 'Boosts logging disabled.', flags: MessageFlags.Ephemeral },
    ]);
  });

  it('should show channel and toggles', async () => {
    const settings = fakeSettings({
      logChannelId: channelId,
      enabled: false,
      logJoins: false,
      logProfile: false,
      logModeration: false,
      logInvites: false,
      logBoosts: false,
    });
    const { interaction, replies } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'view',
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(replies[0]?.flags).toBe(MessageFlags.Ephemeral);
    expect(fieldNames(replies)).toEqual([
      'Log channel',
      'Enabled',
      'Bots',
      'Retention',
      'Joins',
      'Leaves',
      'Profile',
      'Roles',
      'Moderation',
      'Invites',
      'Boosts',
    ]);
    expect(fieldValue(replies, 'Log channel')).toBe(`<#${channelId}>`);
    expect(fieldValue(replies, 'Enabled')).toBe('Disabled');
    expect(fieldValue(replies, 'Retention')).toBe('90 days');
    expect(fieldValue(replies, 'Joins')).toBe('Disabled');
    expect(fieldValue(replies, 'Leaves')).toBe('Enabled');
    expect(fieldValue(replies, 'Profile')).toBe('Disabled');
    expect(fieldValue(replies, 'Roles')).toBe('Enabled');
    expect(fieldValue(replies, 'Moderation')).toBe('Disabled');
    expect(fieldValue(replies, 'Invites')).toBe('Disabled');
    expect(fieldValue(replies, 'Boosts')).toBe('Disabled');
  });

  it('should show unset channel', async () => {
    const settings = fakeSettings();
    const { interaction, replies } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'view',
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(fieldValue(replies, 'Log channel')).toBe('Not set');
  });

  it('should show forever retention', async () => {
    const settings = fakeSettings({ retentionDays: 0 });
    const { interaction, replies } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'view',
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(fieldValue(replies, 'Retention')).toBe('Keep forever');
  });

  it('should toggle bots', async () => {
    const settings = fakeSettings();
    const { interaction, replies } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'bots',
      booleans: { enabled: true },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setBots).toHaveBeenCalledWith(guildId, true);
    expect(replies[0]?.flags).toBe(MessageFlags.Ephemeral);
    expect(replies[0]?.content).toBe('Bot logging enabled.');
  });

  it('should toggle master switch', async () => {
    const settings = fakeSettings();
    const { interaction, replies } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'enabled',
      booleans: { enabled: false },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setEnabled).toHaveBeenCalledWith(guildId, false);
    expect(replies[0]?.flags).toBe(MessageFlags.Ephemeral);
    expect(replies[0]?.content).toBe('Logging disabled.');
  });

  it('should set retention', async () => {
    const settings = fakeSettings();
    const { interaction, replies } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'retention',
      integers: { days: 30 },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setRetention).toHaveBeenCalledWith(guildId, 30);
    expect(replies).toEqual([
      { content: 'Retention set to 30 days.', flags: MessageFlags.Ephemeral },
    ]);
  });

  it('should keep data forever', async () => {
    const settings = fakeSettings();
    const { interaction, replies } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'retention',
      integers: { days: 0 },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setRetention).toHaveBeenCalledWith(guildId, 0);
    expect(replies).toEqual([
      { content: 'Retention set to keep member data forever.', flags: MessageFlags.Ephemeral },
    ]);
  });
});

describe('logchannel', () => {
  it('should save valid channel with view audit log', async () => {
    const settings = fakeSettings();
    const checkChannel = vi.fn<CommandDeps['checkChannel']>().mockResolvedValue({ ok: true });
    const { interaction, replies, edits, deferrals, guild } = fakeInteraction({
      commandName: 'logchannel',
      subcommand: 'set',
      channels: { channel: fakeChannel() },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo, checkChannel }));

    expect(checkChannel).toHaveBeenCalledWith(guild, channelId);
    expect(settings.setChannel).toHaveBeenCalledWith(guildId, channelId);
    expect(deferrals).toEqual([{ flags: MessageFlags.Ephemeral }]);
    expect(replies).toHaveLength(0);
    expect(edits).toEqual([`Log channel set to <#${channelId}>.`]);
  });

  it('should warn without view audit log', async () => {
    const settings = fakeSettings();
    const { interaction, edits } = fakeInteraction({
      commandName: 'logchannel',
      subcommand: 'set',
      guild: fakeGuild({ canViewAudit: false }),
      channels: { channel: fakeChannel() },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setChannel).toHaveBeenCalledWith(guildId, channelId);
    expect(edits).toEqual([
      `Log channel set to <#${channelId}>. Warning: the bot lacks View Audit Log; kick/ban/unban/timeout attribution will be limited until the permission is granted.`,
    ]);
  });

  it('should warn when bot member is missing', async () => {
    const settings = fakeSettings();
    const { interaction, edits } = fakeInteraction({
      commandName: 'logchannel',
      subcommand: 'set',
      guild: fakeGuild({ canViewAudit: null }),
      channels: { channel: fakeChannel() },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setChannel).toHaveBeenCalledWith(guildId, channelId);
    expect(edits).toEqual([
      `Log channel set to <#${channelId}>. Warning: the bot lacks View Audit Log; kick/ban/unban/timeout attribution will be limited until the permission is granted. Warning: the bot lacks Manage Guild; invite tracking will be disabled until the permission is granted.`,
    ]);
  });

  it('should warn without manage guild', async () => {
    const settings = fakeSettings();
    const { interaction, edits } = fakeInteraction({
      commandName: 'logchannel',
      subcommand: 'set',
      guild: fakeGuild({ canManageGuild: false }),
      channels: { channel: fakeChannel() },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setChannel).toHaveBeenCalledWith(guildId, channelId);
    expect(edits).toEqual([
      `Log channel set to <#${channelId}>. Warning: the bot lacks Manage Guild; invite tracking will be disabled until the permission is granted.`,
    ]);
  });

  it('should warn when everyone can view', async () => {
    const settings = fakeSettings();
    const { interaction, edits } = fakeInteraction({
      commandName: 'logchannel',
      subcommand: 'set',
      channels: { channel: fakeChannel(true) },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setChannel).toHaveBeenCalledWith(guildId, channelId);
    expect(edits).toEqual([
      `Log channel set to <#${channelId}>. Warning: @everyone can view this channel (or its permissions could not be read); member data will be visible.`,
    ]);
  });

  it('should warn when permissions unreadable', async () => {
    const settings = fakeSettings();
    const { interaction, edits } = fakeInteraction({
      commandName: 'logchannel',
      subcommand: 'set',
      channels: { channel: fakeChannel(null) },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setChannel).toHaveBeenCalledWith(guildId, channelId);
    expect(edits).toEqual([
      `Log channel set to <#${channelId}>. Warning: @everyone can view this channel (or its permissions could not be read); member data will be visible.`,
    ]);
  });

  it('should refuse invalid channel', async () => {
    const settings = fakeSettings();
    const reason = `Bot lacks SendMessages in log channel ${channelId}`;
    const checkChannel = vi
      .fn<CommandDeps['checkChannel']>()
      .mockResolvedValue({ ok: false, reason });
    const { interaction, replies, edits, deferrals } = fakeInteraction({
      commandName: 'logchannel',
      subcommand: 'set',
      channels: { channel: fakeChannel() },
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo, checkChannel }));

    expect(settings.setChannel).not.toHaveBeenCalled();
    expect(deferrals).toEqual([{ flags: MessageFlags.Ephemeral }]);
    expect(replies).toHaveLength(0);
    expect(edits).toEqual([`Cannot use <#${channelId}>: ${reason}`]);
  });

  it('should clear channel', async () => {
    const settings = fakeSettings({ logChannelId: channelId });
    const { interaction, replies, edits, deferrals } = fakeInteraction({
      commandName: 'logchannel',
      subcommand: 'disable',
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo }));

    expect(settings.setChannel).toHaveBeenCalledWith(guildId, null);
    expect(deferrals).toHaveLength(0);
    expect(edits).toHaveLength(0);
    expect(replies).toEqual([{ content: 'Log channel disabled.', flags: MessageFlags.Ephemeral }]);
  });

  it('should send test embed', async () => {
    const settings = fakeSettings({ logChannelId: channelId });
    const send = vi.fn<CommandDeps['send']>().mockResolvedValue(undefined);
    const { interaction, replies, edits, deferrals, guild } = fakeInteraction({
      commandName: 'logchannel',
      subcommand: 'test',
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo, send }));

    expect(send).toHaveBeenCalledWith(guild, channelId, expect.any(EmbedBuilder));
    expect(send.mock.calls[0]?.[2].data.title).toBe('Log channel test');
    expect(deferrals).toEqual([{ flags: MessageFlags.Ephemeral }]);
    expect(replies).toHaveLength(0);
    expect(edits).toEqual([`Test message sent to <#${channelId}>.`]);
  });

  it('should report test failure', async () => {
    const settings = fakeSettings({ logChannelId: channelId });
    const send = vi.fn<CommandDeps['send']>().mockRejectedValue(new Error('missing access'));
    const { logger, error } = fakeLogger();
    const { interaction, replies, edits, deferrals } = fakeInteraction({
      commandName: 'logchannel',
      subcommand: 'test',
    });

    await expect(
      runCommand(interaction, buildDeps({ settings: settings.repo, send, logger })),
    ).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), guildId, channelId }),
      'Log channel test failed',
    );
    expect(deferrals).toEqual([{ flags: MessageFlags.Ephemeral }]);
    expect(replies).toHaveLength(0);
    expect(edits).toEqual(['Test failed; check the bot logs.']);
  });

  it('should refuse test without channel', async () => {
    const settings = fakeSettings();
    const send = vi.fn<CommandDeps['send']>().mockResolvedValue(undefined);
    const { interaction, replies, edits, deferrals } = fakeInteraction({
      commandName: 'logchannel',
      subcommand: 'test',
    });

    await runCommand(interaction, buildDeps({ settings: settings.repo, send }));

    expect(send).not.toHaveBeenCalled();
    expect(deferrals).toEqual([{ flags: MessageFlags.Ephemeral }]);
    expect(replies).toHaveLength(0);
    expect(edits).toEqual(['No log channel configured. Use /logchannel set first.']);
  });
});

describe('interactionCreate', () => {
  it('should ignore non-command interactions', async () => {
    const settings = fakeSettings();
    const { logger, error } = fakeLogger();
    const { interaction, replies, edits, deferrals } = fakeInteraction({ command: false });

    await handleInteraction(interaction, buildDeps({ settings: settings.repo, logger }));

    expect(replies).toHaveLength(0);
    expect(edits).toHaveLength(0);
    expect(deferrals).toHaveLength(0);
    expect(settings.get).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('should report command failure', async () => {
    const settings = fakeSettings();
    settings.get.mockImplementation(() => {
      throw new Error('boom');
    });
    const { logger, error } = fakeLogger();
    const { interaction, replies, deferrals } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'view',
    });

    await handleInteraction(interaction, buildDeps({ settings: settings.repo, logger }));

    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'settings', guildId, err: expect.any(Error) }),
      'Command failed',
    );
    expect(deferrals).toHaveLength(0);
    expect(replies).toEqual([{ content: 'Command failed.', flags: MessageFlags.Ephemeral }]);
  });

  it('should edit deferred failure', async () => {
    const { logger, error } = fakeLogger();
    const checkChannel = vi.fn<CommandDeps['checkChannel']>().mockRejectedValue(new Error('boom'));
    const { interaction, replies, edits, deferrals } = fakeInteraction({
      commandName: 'logchannel',
      subcommand: 'set',
      channels: { channel: fakeChannel() },
    });

    await handleInteraction(interaction, buildDeps({ logger, checkChannel }));

    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'logchannel', guildId, err: expect.any(Error) }),
      'Command failed',
    );
    expect(deferrals).toEqual([{ flags: MessageFlags.Ephemeral }]);
    expect(replies).toHaveLength(0);
    expect(edits).toEqual(['Command failed.']);
  });

  it('should skip reply after already replied', async () => {
    const settings = fakeSettings();
    settings.get.mockImplementation(() => {
      throw new Error('boom');
    });
    const { logger } = fakeLogger();
    const { interaction, replies, edits, deferrals } = fakeInteraction({
      commandName: 'settings',
      subcommand: 'view',
      replied: true,
    });

    await handleInteraction(interaction, buildDeps({ settings: settings.repo, logger }));

    expect(deferrals).toHaveLength(0);
    expect(replies).toHaveLength(0);
    expect(edits).toHaveLength(0);
  });
});
