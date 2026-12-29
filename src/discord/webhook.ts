import 'server-only';
import { z } from 'zod';
import { FlowInputError } from '@/ai/errors';
import { DISCORD_MAX, hasRawLinks } from '@/lib/discord-recap';

/**
 * Posts a recap to the players' Discord channel.
 *
 * Anyone holding the webhook address can post to that channel, so it lives in
 * `DISCORD_RECAP_WEBHOOK_URL` on the server and nowhere else: never returned to
 * the browser, never logged, never in Firestore. That includes errors: Node's
 * "Invalid URL" and fetch errors can quote the address, so nothing caught here
 * is logged or rethrown as it came.
 */

const field = (what: string, max: number) =>
  z.string().trim().min(1, `The ${what} is empty.`).max(max, `The ${what} is over Discord's ${max.toLocaleString('en-US')} characters.`)
    .refine(s => !hasRawLinks(s), `The ${what} still has [[ or ]] in it.`);

const DiscordRecapSchema = z.object({
  header: field('header', DISCORD_MAX.header),
  title: field('title', DISCORD_MAX.title),
  text: field('recap', DISCORD_MAX.text),
});

const HOSTS = new Set(['discord.com', 'discordapp.com', 'canary.discord.com', 'ptb.discord.com']);

function webhookUrl(): URL {
  const raw = process.env.DISCORD_RECAP_WEBHOOK_URL?.trim();
  if (!raw) {
    throw new FlowInputError('Discord isn’t connected yet. Set DISCORD_RECAP_WEBHOOK_URL on the server and restart it.');
  }
  let url: URL | null = null;
  try { url = new URL(raw); } catch { /* reported below, without the address */ }
  if (url?.protocol !== 'https:' || !HOSTS.has(url.host) || !/^\/api\/(v\d+\/)?webhooks\/\d+\/[\w-]+\/?$/.test(url.pathname)) {
    throw new FlowInputError('DISCORD_RECAP_WEBHOOK_URL isn’t a Discord webhook address. Copy it again from the channel’s settings.');
  }
  // Without this Discord answers before it has tried to post, so a refusal looks like success.
  url.searchParams.set('wait', 'true');
  return url;
}

export async function postRecap(input: unknown): Promise<{ posted: true }> {
  const parsed = DiscordRecapSchema.safeParse(input);
  if (!parsed.success) throw new FlowInputError(parsed.error.errors[0]?.message ?? 'Invalid input');
  const { header, title, text } = parsed.data;
  const url = webhookUrl();

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        // An embed holds 4,096 characters; a plain message only 2,000, less than many recaps.
        embeds: [{ author: { name: header }, title, description: text, color: 0xff5a2a }],
        // A recap that quotes "@everyone" must not ping anyone.
        allowed_mentions: { parse: [] },
      }),
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    console.error('[postRecap] no answer from Discord:', (e as Error)?.name);
    // It may have posted and only the answer got lost, so don't invite a blind retry.
    throw new FlowInputError('Discord didn’t answer. Check the channel before you try again: the recap may have posted.');
  }

  if (res.ok) return { posted: true };

  console.error('[postRecap] Discord answered', res.status);
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    throw new FlowInputError('Discord doesn’t recognise the webhook. It may have been deleted. Make a new one and update DISCORD_RECAP_WEBHOOK_URL.');
  }
  if (res.status === 429) throw new FlowInputError('Discord is asking us to slow down. Nothing was posted. Try again in a minute.');
  if (res.status >= 500) throw new FlowInputError('Discord is having trouble. Check the channel before you try again.');
  throw new FlowInputError(`Discord refused the post (error ${res.status}). Nothing was posted.`);
}
