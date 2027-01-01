import { z } from 'zod';

/**
 * NPCs the players can talk to in Discord with /talk. Client-safe: the
 * settings' shape and limits, shared by the dialog, the actions and the bot.
 */

/** `test`: only in the DM's private channel. `open`: in the players' channel too. */
export type NpcChatState = 'off' | 'test' | 'open';

/**
 * Saved as `npc.chat`. `persona`, `knows` and `doneLine` are the ONLY things
 * about the campaign the AI behind an NPC is ever given. Players will try to
 * talk secrets out of it, so nothing is read from the rest of the page:
 * not `secret`, not `wants`, not even the page's own `knows`.
 */
export type NpcChat = {
  state: NpcChatState;
  /** Who they are and how they talk. */
  persona: string;
  /** Everything they can tell a player. */
  knows: string;
  /** Said, without the AI, once a player has used up their replies. */
  doneLine: string;
  /** Replies each player gets before the NPC runs out of things to say. */
  replies: number;
  /** Hours from a player's first message until they can talk again. */
  hours: number;
};

/** Saved as `campaign.npcChat`: where /talk works. Names are for display. */
export type NpcChatPlace = {
  guildId: string;
  guildName: string;
  testChannelId: string;
  testChannelName: string;
  playChannelId?: string;
  playChannelName?: string;
};

export const NPC_CHAT_MAX = { persona: 1_500, knows: 4_000, doneLine: 300, replies: 20, hours: 168, question: 300 } as const;

/** Replies one NPC gives everyone together in a day, whatever each player has left. Bounds the bill. */
export const NPC_DAILY_REPLIES = 40;

/** Exchanges an NPC remembers with each player. */
export const NPC_MEMORY = 6;

export const NPC_CHAT_DEFAULTS: NpcChat = {
  state: 'off',
  persona: '',
  knows: '',
  doneLine: 'That’s all I’ve got for you just now. Come back later.',
  replies: 5,
  hours: 24,
};

export const NpcChatSchema = z.object({
  state: z.enum(['off', 'test', 'open']),
  persona: z.string().trim().min(1, 'Say who they are and how they talk first.').max(NPC_CHAT_MAX.persona),
  knows: z.string().trim().max(NPC_CHAT_MAX.knows),
  doneLine: z.string().trim().min(1, 'Write the line for when they’ve run out of things to say.').max(NPC_CHAT_MAX.doneLine),
  replies: z.number().int().min(1).max(NPC_CHAT_MAX.replies),
  hours: z.number().int().min(1).max(NPC_CHAT_MAX.hours),
});

export type NpcExchange = { question: string; answer: string };

/** One line of the DM's record of who said what. Written by the bot only. */
export type NpcChatLogEntry = NpcExchange & {
  id: string;
  /** The player's name in Discord. */
  who: string;
  at: string;
  /** Said in the DM's private channel. */
  test: boolean;
  failed: boolean;
};

export type DiscordServer = {
  id: string;
  name: string;
  channels: { id: string; name: string; isPrivate: boolean }[];
};
