import { type NextRequest } from 'next/server';
import { getAnthropicHeaders, CLAUDE_MODEL } from '@/ai/anthropic-client';
import { LiveSessionInputSchema, buildCampaignSystemPrompt } from '@/ai/flows/live-session-flow';
import { authErrorMessage, authErrorStatus, requireUser } from '@/firebase/require-user';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const idToken = req.headers.get('Authorization')?.replace('Bearer ', '');
  try {
    await requireUser(idToken);
  } catch (e) {
    // The body is the reason, written for the DM: the co-pilot shows it as-is.
    return new Response(authErrorMessage(e), { status: authErrorStatus(e) });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response('Bad request', { status: 400 });
  }

  const parsed = LiveSessionInputSchema.safeParse(body);
  if (!parsed.success) {
    return new Response(parsed.error.errors[0]?.message ?? 'Invalid input', { status: 400 });
  }

  const { campaign, tonight } = buildCampaignSystemPrompt(parsed.data.campaignContext);

  const headers = {
    ...getAnthropicHeaders(),
    'anthropic-beta': 'prompt-caching-2024-07-31',
  };

  let upstream: Response;
  try {
    upstream = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: CLAUDE_MODEL,
        max_tokens: 1024,
        temperature: 0.75,
        // An hour, not the default five minutes: questions at the table come
        // further apart than that, and each miss pays for the whole story again.
        system: [
          { type: 'text', text: campaign, cache_control: { type: 'ephemeral', ttl: '1h' } },
          { type: 'text', text: tonight },
        ],
        messages: parsed.data.messages,
        stream: true,
      }),
    });
  } catch (e) {
    console.error('[live-session stream] Network error:', e);
    return new Response('Upstream network error', { status: 502 });
  }

  if (!upstream.ok) {
    const err = await upstream.text();
    console.error(`[live-session stream] Anthropic ${upstream.status}:`, err);
    return new Response('AI service error', { status: 502 });
  }

  return new Response(upstream.body, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'X-Accel-Buffering': 'no',
    },
  });
}
