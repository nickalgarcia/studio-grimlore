import { after, NextResponse, type NextRequest } from 'next/server';
import { isFromDiscord } from '@/discord/bot';
import type { TalkInteraction } from '@/discord/npc-chat';

export const runtime = 'nodejs';
/** Long enough for the AI's reply, which is sent after the response. */
export const maxDuration = 60;

const PING = 1;
const COMMAND = 2;
const AUTOCOMPLETE = 4;

/**
 * Where Discord sends /talk. The players have no Firebase account, so the gate
 * here is Discord's signature rather than `requireUser()`, and it comes first.
 *
 * Discord waits three seconds. The handlers pull in firebase-admin, so they
 * load only once they are needed, and the reply is filled in afterwards.
 */
export async function POST(req: NextRequest) {
  const body = await req.text();
  if (!isFromDiscord(body, req.headers.get('X-Signature-Ed25519'), req.headers.get('X-Signature-Timestamp'))) {
    return new Response('Bad signature', { status: 401 });
  }

  let interaction: TalkInteraction & { type?: number };
  try {
    interaction = JSON.parse(body);
  } catch {
    return new Response('Bad request', { status: 400 });
  }

  if (interaction.type === PING) return NextResponse.json({ type: 1 });

  if (interaction.data?.name !== 'talk') return new Response('Unknown command', { status: 400 });

  if (interaction.type === AUTOCOMPLETE) {
    let choices: { name: string; value: string }[] = [];
    try {
      choices = await (await import('@/discord/npc-chat')).suggestTalkers(interaction);
    } catch (e) {
      // No suggestions, but a typed name still works.
      console.error('[talk suggestions]', e);
    }
    return NextResponse.json({ type: 8, data: { choices } });
  }

  if (interaction.type === COMMAND) {
    after(async () => (await import('@/discord/npc-chat')).answerTalk(interaction));
    return NextResponse.json({ type: 5 });
  }

  return new Response('Unknown interaction', { status: 400 });
}
