import 'server-only';
import { z } from 'zod';
import { FlowInputError } from '@/ai/errors';
import { seal, unseal } from '@/discord/seal';
import { isRefusedName, JOB_MAX } from '@/lib/discord-job';
import { DISCORD_MAX, hasRawLinks } from '@/lib/discord-recap';

/**
 * Connects a campaign to its players' Discord channels, and posts recaps and jobs there.
 *
 * Anyone holding a webhook address can post to that channel. The plain address
 * exists only inside these functions: the DM pastes it once, it is checked with
 * Discord, and what goes back to be saved is sealed (see seal.ts). Never return
 * or log it. That includes errors: Node's "Invalid URL" and fetch errors can
 * quote the address, so nothing caught here is logged or rethrown as it came.
 */

const field = (what: string, max: number) =>
  z.string().trim().min(1, `The ${what} is empty.`).max(max, `The ${what} is over Discord's ${max.toLocaleString('en-US')} characters.`)
    .refine(s => !hasRawLinks(s), `The ${what} still has [[ or ]] in it.`);

const DiscordRecapSchema = z.object({
  header: field('header', DISCORD_MAX.header),
  title: field('title', DISCORD_MAX.title),
  text: field('recap', DISCORD_MAX.text),
});

const DiscordJobSchema = z.object({
  from: z.string().trim().max(JOB_MAX.from, `The name is over Discord's ${JOB_MAX.from} characters.`)
    .refine(s => !hasRawLinks(s), 'The name still has [[ or ]] in it.')
    .refine(s => !isRefusedName(s), 'Discord doesn’t allow “Discord” or “Clyde” in the name a post is from.'),
  title: field('title', JOB_MAX.title),
  text: field('job', JOB_MAX.text),
});

const HOSTS = new Set(['discord.com', 'discordapp.com', 'canary.discord.com', 'ptb.discord.com']);

/** Firestore's own ids. Each campaign has its own channels; there is no shared fallback. */
function campaignIdOf(id: unknown): string {
  if (typeof id !== 'string' || !/^[A-Za-z0-9]{1,64}$/.test(id)) throw new FlowInputError('That isn’t a campaign Discord can be connected to.');
  return id;
}

/** The address rebuilt from its checked parts, so nothing else pasted along with it is kept or fetched. */
function webhookUrl(raw: unknown): URL {
  let url: URL | null = null;
  try { if (typeof raw === 'string' && raw.length <= 500) url = new URL(raw.trim()); } catch { /* reported below, without the address */ }
  const path = url && /^\/api\/(?:v\d+\/)?webhooks\/(\d{1,25})\/([\w-]{1,200})\/?$/.exec(url.pathname);
  if (!url || url.protocol !== 'https:' || !HOSTS.has(url.host) || !path) {
    throw new FlowInputError('That isn’t a Discord webhook address. Copy it again from the channel’s settings.');
  }
  const clean = new URL(`https://discord.com/api/webhooks/${path[1]}/${path[2]}`);
  const thread = url.searchParams.get('thread_id');
  if (thread && /^\d{1,25}$/.test(thread)) clean.searchParams.set('thread_id', thread);
  return clean;
}

const GONE = 'Discord doesn’t recognise the webhook. It may have been deleted. Make a new one and connect it here.';

/** What is saved on the campaign: safe for the browser to hold. */
export async function connect(uid: string, campaignId: unknown, address: unknown): Promise<{ sealed: string; webhookName: string }> {
  const id = campaignIdOf(campaignId);
  const url = webhookUrl(address);
  // Before asking Discord, so a server without a key says so first.
  const sealed = seal(url.href, uid, id);

  let name: unknown;
  let status: number;
  try {
    const res = await fetch(new URL(url.pathname, url), { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    status = res.status;
    // The reply repeats the token, so take the name and drop the rest.
    if (res.ok) name = ((await res.json()) as { name?: unknown } | null)?.name;
  } catch (e) {
    console.error('[connectDiscord] no answer from Discord:', (e as Error)?.name);
    throw new FlowInputError('Discord didn’t answer. Nothing was saved. Try again in a minute.');
  }
  if (status === 401 || status === 403 || status === 404) throw new FlowInputError(GONE);
  if (status < 200 || status >= 300) throw new FlowInputError(`Discord couldn’t check the webhook (error ${status}). Nothing was saved. Try again in a minute.`);
  return { sealed, webhookName: (typeof name === 'string' && name.trim().slice(0, 100)) || 'Unnamed webhook' };
}

/** Sends one message. `what` names it in the errors the DM sees. */
async function send(
  what: 'recap' | 'job', uid: string, campaignId: unknown, sealed: unknown, body: Record<string, unknown>,
): Promise<{ posted: true }> {
  const url = webhookUrl(unseal(sealed, uid, campaignIdOf(campaignId)));
  // An address can point at one thread. A job starts its own, and Discord refuses a post that asks for both.
  if (what === 'job') url.searchParams.delete('thread_id');
  // Without this Discord answers before it has tried to post, so a refusal looks like success.
  url.searchParams.set('wait', 'true');

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Text that quotes "@everyone" must not ping anyone.
      body: JSON.stringify({ ...body, allowed_mentions: { parse: [] } }),
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    console.error(`[post ${what}] no answer from Discord:`, (e as Error)?.name);
    // It may have posted and only the answer got lost, so don't invite a blind retry.
    throw new FlowInputError(`Discord didn’t answer. Check the channel before you try again: the ${what} may have posted.`);
  }

  if (res.ok) return { posted: true };

  // Discord's own number for what went wrong. Only the number: the rest of the reply isn't ours to log.
  const code = await res.json().then((b: { code?: unknown } | null) => b?.code, () => undefined);
  console.error(`[post ${what}] Discord answered`, res.status, typeof code === 'number' ? code : '');
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    throw new FlowInputError(GONE);
  }
  if (res.status === 429) throw new FlowInputError('Discord is asking us to slow down. Nothing was posted. Try again in a minute.');
  if (res.status >= 500) throw new FlowInputError('Discord is having trouble. Check the channel before you try again.');
  const known = typeof code === 'number' ? REFUSALS[code] : undefined;
  throw new FlowInputError(known ?? `Discord refused the post (error ${res.status}). Nothing was posted.`);
}

/** Refusals the DM can fix in Discord, by Discord's error code. */
const REFUSALS: Record<number, string> = {
  40067: 'This forum requires a tag on every post, and a webhook can’t pick one by name. Turn off “Require people to select tags” in the channel’s settings. Nothing was posted.',
  220001: 'That webhook belongs to a forum channel, and recaps need a text channel. Connect a different one. Nothing was posted.',
  220003: 'That webhook’s channel isn’t a forum, and jobs need one. Connect a webhook from your job board. Nothing was posted.',
};

export async function postRecap(uid: string, campaignId: unknown, sealed: unknown, input: unknown): Promise<{ posted: true }> {
  const parsed = DiscordRecapSchema.safeParse(input);
  if (!parsed.success) throw new FlowInputError(parsed.error.errors[0]?.message ?? 'Invalid input');
  const { header, title, text } = parsed.data;
  return send('recap', uid, campaignId, sealed, {
    // An embed holds 4,096 characters; a plain message only 2,000, less than many recaps.
    embeds: [{ author: { name: header }, title, description: text, color: 0xff5a2a }],
  });
}

/** Starts a new post on the job board. Tags are the DM's to set in Discord: a webhook can't change them later. */
export async function postJob(uid: string, campaignId: unknown, sealed: unknown, input: unknown): Promise<{ posted: true }> {
  const parsed = DiscordJobSchema.safeParse(input);
  if (!parsed.success) throw new FlowInputError(parsed.error.errors[0]?.message ?? 'Invalid input');
  const { from, title, text } = parsed.data;
  return send('job', uid, campaignId, sealed, {
    thread_name: title,
    // Plain text, not an embed, so it reads as the NPC talking.
    content: text,
    ...(from ? { username: from } : {}),
  });
}
