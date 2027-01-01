import 'server-only';
import { createPublicKey, verify } from 'node:crypto';
import { FlowInputError } from '@/ai/errors';
import type { DiscordServer } from '@/lib/npc-chat';

/**
 * Talks to Discord as the app's bot, for /talk. Recaps and jobs don't use this:
 * they go through each campaign's own webhook (webhook.ts).
 *
 * DISCORD_BOT_TOKEN controls the bot, so it never leaves this file. Neither
 * does an interaction's token: for 15 minutes it can post as the bot.
 */

const API = 'https://discord.com/api/v10';
/** A DER header that turns Discord's bare 32-byte key into one Node can read. */
const ED25519_DER = Buffer.from('302a300506032b6570032100', 'hex');
const MAX_AGE_SECONDS = 300;

/**
 * Anyone can post to the interactions route, so this is the only thing between
 * a stranger and the Anthropic key. Fails closed when the key isn't set.
 */
export function isFromDiscord(body: string, signature: string | null, timestamp: string | null): boolean {
  const key = process.env.DISCORD_PUBLIC_KEY?.trim();
  if (!key || !/^[0-9a-f]{64}$/i.test(key)) {
    console.error('[discord] DISCORD_PUBLIC_KEY is missing or isn’t a key');
    return false;
  }
  if (!signature || !/^[0-9a-f]{128}$/i.test(signature) || !timestamp || !/^\d{1,12}$/.test(timestamp)) return false;
  // A recorded request can't be played back later.
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > MAX_AGE_SECONDS) return false;
  try {
    const publicKey = createPublicKey({ key: Buffer.concat([ED25519_DER, Buffer.from(key, 'hex')]), format: 'der', type: 'spki' });
    return verify(null, Buffer.from(timestamp + body), publicKey, Buffer.from(signature, 'hex'));
  } catch {
    return false;
  }
}

async function asBot<T>(path: string, init?: { method: string; body: unknown }): Promise<T> {
  const token = process.env.DISCORD_BOT_TOKEN?.trim();
  if (!token) throw new FlowInputError('The Discord bot isn’t set up on the server yet. Set DISCORD_BOT_TOKEN and restart it.');
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: init?.method ?? 'GET',
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      ...(init ? { body: JSON.stringify(init.body) } : {}),
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    console.error('[discord bot] no answer from Discord:', (e as Error)?.name);
    throw new FlowInputError('Discord didn’t answer. Try again in a minute.');
  }
  if (res.ok) return await res.json() as T;
  console.error('[discord bot] Discord answered', res.status);
  if (res.status === 401) throw new FlowInputError('Discord doesn’t accept the bot’s token. Reset it in the Developer Portal and set DISCORD_BOT_TOKEN again.');
  if (res.status === 403 || res.status === 404) throw new FlowInputError('The bot isn’t in that Discord server, or was added without the right to have commands. Add it again with the invite link.');
  if (res.status === 429) throw new FlowInputError('Discord is asking us to slow down. Try again in a minute.');
  throw new FlowInputError(`Discord couldn’t do that (error ${res.status}). Try again in a minute.`);
}

const applicationId = async () => (await asBot<{ id: string }>('/applications/@me')).id;

const TEXT_CHANNEL = 0;
const VIEW_CHANNEL = BigInt(1024);

/** The servers the bot is in, and the link that adds it to one. It needs no permissions: replies to a command don't use any. */
export async function listServers(): Promise<{ servers: DiscordServer[]; inviteUrl: string }> {
  const [id, guilds] = await Promise.all([applicationId(), asBot<{ id: string; name: string }[]>('/users/@me/guilds')]);
  const servers = await Promise.all(guilds.slice(0, 10).map(async g => {
    const channels = await asBot<{
      id: string; name: string; type: number; position?: number;
      permission_overwrites?: { id: string; deny: string }[];
    }[]>(`/guilds/${g.id}/channels`);
    return {
      id: g.id,
      name: g.name,
      channels: channels.filter(c => c.type === TEXT_CHANNEL)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
        .map(c => ({
          id: c.id,
          name: c.name,
          // The @everyone role has the server's own id.
          isPrivate: !!c.permission_overwrites?.some(o => o.id === g.id && (BigInt(o.deny) & VIEW_CHANNEL) === VIEW_CHANNEL),
        })),
    };
  }));
  return { servers, inviteUrl: `https://discord.com/oauth2/authorize?client_id=${id}&scope=bot+applications.commands&permissions=0` };
}

const MANAGE_SERVER = '32';

/**
 * Creates or updates /talk in one server. Until an NPC is open, only people who
 * manage the server see the command, so testing doesn't show in the players' menu.
 */
export async function registerTalk(guildId: string, visible: boolean, questionMax: number): Promise<void> {
  await asBot(`/applications/${await applicationId()}/guilds/${guildId}/commands`, {
    method: 'POST',
    body: {
      name: 'talk',
      type: 1,
      description: 'Talk to someone in the world',
      default_member_permissions: visible ? null : MANAGE_SERVER,
      options: [
        { type: 3, name: 'npc', description: 'Who you’re talking to', required: true, autocomplete: true },
        { type: 3, name: 'message', description: 'What you say to them', required: true, max_length: questionMax },
      ],
    },
  });
}

/** Takes /talk out of a server that no campaign uses any more. It is the bot's only command, so the list becomes empty. */
export async function removeTalk(guildId: string): Promise<void> {
  await asBot(`/applications/${await applicationId()}/guilds/${guildId}/commands`, { method: 'PUT', body: [] });
}

/** Fills in the "thinking…" message that the route answered with. False when Discord didn't take it. */
export async function finishReply(appId: string, token: string, body: Record<string, unknown>): Promise<boolean> {
  if (!/^\d{1,25}$/.test(appId)) return false;
  try {
    const res = await fetch(`${API}/webhooks/${appId}/${encodeURIComponent(token)}/messages/@original`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      // An NPC talked into saying "@everyone" must not ping anyone.
      body: JSON.stringify({ ...body, allowed_mentions: { parse: [] } }),
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error('[talk] Discord refused the reply:', res.status);
    return res.ok;
  } catch (e) {
    // The name only: a fetch error can quote the address, which holds the token.
    console.error('[talk] could not send the reply:', (e as Error)?.name);
    return false;
  }
}
