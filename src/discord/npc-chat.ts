import 'server-only';
import type { DocumentReference } from 'firebase-admin/firestore';
import { FlowInputError } from '@/ai/errors';
import { npcReply } from '@/ai/flows/npc-chat-flow';
import { finishReply, registerTalk, removeTalk } from '@/discord/bot';
import { adminFirestore } from '@/firebase/admin-firestore';
import { allowedUids } from '@/firebase/require-user';
import {
  NPC_CHAT_MAX, NPC_DAILY_REPLIES, NPC_MEMORY, NpcChatSchema,
  type NpcChat, type NpcChatLogEntry, type NpcChatPlace, type NpcExchange,
} from '@/lib/npc-chat';

/**
 * /talk: a player says something to an NPC in Discord, and the NPC answers.
 *
 * Under the NPC's document, written only here and read by the DM through the
 * actions (firestore.rules has no entry for them, so a browser can't):
 * - `chatPlayers/{discordUserId}`: replies used, and the last few exchanges
 * - `chatTotals/day`: replies given to everyone
 * - `chatLog/{interactionId}`: what was said, for the DM to read
 */

/** The parts of Discord's interaction this uses. */
export type TalkInteraction = {
  id: string;
  application_id: string;
  token: string;
  guild_id?: string;
  channel_id?: string;
  channel?: { parent_id?: string | null };
  member?: { nick?: string | null; user?: { id: string; username: string; global_name?: string | null } };
  data?: { name?: string; options?: { name: string; value?: unknown; focused?: boolean }[] };
};

type Talker = { ref: DocumentReference; id: string; name: string; aliases: string[]; chat: NpcChat; test: boolean };
type Used = { count: number; since: number };
type PlayerDoc = Used & { recent: NpcExchange[] };

const HOUR = 3_600_000;
const AI_TIMEOUT = 40_000;

const option = (i: TalkInteraction, name: string) => {
  const value = i.data?.options?.find(o => o.name === name)?.value;
  return typeof value === 'string' ? value.trim() : '';
};

/** Who answers in this channel: nobody, unless the DM connected it. */
async function talkersIn(i: TalkInteraction): Promise<Talker[]> {
  if (!i.guild_id) return [];
  // A thread has its own id; it counts as the channel it hangs under.
  const channels = [i.channel_id, i.channel?.parent_id].filter(Boolean);
  const db = adminFirestore();
  const out: Talker[] = [];
  for (const uid of allowedUids()) {
    const campaigns = await db.collection(`users/${uid}/campaigns`).where('npcChat.guildId', '==', i.guild_id).get();
    for (const campaign of campaigns.docs) {
      const place = campaign.data().npcChat as NpcChatPlace;
      const test = channels.includes(place.testChannelId);
      if (!test && !(place.playChannelId && channels.includes(place.playChannelId))) continue;
      const npcs = await campaign.ref.collection('npcs').where('chat.state', 'in', test ? ['test', 'open'] : ['open']).get();
      for (const n of npcs.docs) {
        const { name, aliases, chat } = n.data();
        const parsed = NpcChatSchema.safeParse(chat);
        if (parsed.success) out.push({ ref: n.ref, id: n.id, name, aliases: aliases ?? [], chat: parsed.data, test });
      }
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export async function suggestTalkers(i: TalkInteraction): Promise<{ name: string; value: string }[]> {
  const typed = fold(option(i, 'npc'));
  return (await talkersIn(i))
    .filter(t => fold(t.name).includes(typed))
    .slice(0, 25)
    .map(t => ({ name: t.name.slice(0, 100), value: t.id }));
}

/** By the id a suggestion fills in, or by a name typed past the suggestions. */
function pick(talkers: Talker[], said: string): Talker | undefined {
  const s = fold(said);
  return talkers.find(t => t.id === said)
    ?? talkers.find(t => [t.name, ...t.aliases].some(n => fold(n) === s))
    ?? talkers.find(t => fold(t.name).split(/\s+/).includes(s));
}

const current = (used: Partial<Used> | undefined, hours: number, now: number): Used =>
  (used?.since && used.count !== undefined && now - used.since < hours * HOUR ? { count: used.count, since: used.since } : { count: 0, since: now });

/**
 * Takes one reply off the player's count before the AI is called, in a
 * transaction, so two messages at once can't both be the last one.
 */
async function takeReply(t: Talker, interactionId: string, playerId: string, entry: Omit<NpcChatLogEntry, 'id'>) {
  const db = adminFirestore();
  const player = t.ref.collection('chatPlayers').doc(playerId);
  const day = t.ref.collection('chatTotals').doc('day');
  const log = t.ref.collection('chatLog').doc(interactionId);
  return db.runTransaction(async tx => {
    const [playerSnap, daySnap, logSnap] = await tx.getAll(player, day, log);
    if (logSnap.exists) return { kind: 'repeat' as const };
    const now = Date.now();
    const was = playerSnap.data() as PlayerDoc | undefined;
    const mine = current(was, t.chat.hours, now);
    const all = current(daySnap.data() as Used | undefined, 24, now);
    if (mine.count >= t.chat.replies || all.count >= NPC_DAILY_REPLIES) return { kind: 'done' as const };
    const recent = was?.recent ?? [];
    tx.set(player, { ...mine, count: mine.count + 1, recent });
    tx.set(day, { ...all, count: all.count + 1 });
    // Marked failed until there is an answer, so a crash in between shows as one.
    tx.set(log, entry);
    return { kind: 'go' as const, player, log, recent, since: mine.since, last: mine.count + 1 >= t.chat.replies };
  });
}

/** Gives a turn back when the player got no answer. The day's total keeps it, so failures can't loop for free. */
async function refund(player: DocumentReference, since: number): Promise<void> {
  await adminFirestore().runTransaction(async tx => {
    const now = (await tx.get(player)).data() as PlayerDoc | undefined;
    // A different `since` means the count was reset in the meantime.
    if (now?.since === since && now.count > 0) tx.update(player, { count: now.count - 1 });
  });
}

/** Keeps a player's own formatting and links from passing as the NPC's. */
const plain = (s: string) => s.replace(/\s+/g, ' ').replace(/([\\*_~`|>[\]()#])/g, '\\$1');

const says = (t: Talker, who: string, question: string, answer: string) => ({
  embeds: [{
    author: { name: t.name.slice(0, 256) },
    description: `> **${plain(who)}:** ${plain(question)}\n\n${answer.replace(/[[\]]/g, '\\$&')}`,
    color: 0xff5a2a,
  }],
});

export async function answerTalk(i: TalkInteraction): Promise<void> {
  const send = (body: Record<string, unknown>) => finishReply(i.application_id, i.token, body);
  try {
    const user = i.member?.user;
    const question = option(i, 'message').slice(0, NPC_CHAT_MAX.question);
    const talkers = await talkersIn(i);
    if (!user || !question || !talkers.length) return void await send({ content: 'There’s nobody to talk to here.' });
    const t = pick(talkers, option(i, 'npc'));
    if (!t) return void await send({ content: `Nobody by that name is here. You can talk to ${talkers.map(x => x.name).join(', ').slice(0, 1_500)}.` });

    const who = (i.member?.nick || user.global_name || user.username).slice(0, 80);
    const turn = await takeReply(t, i.id, user.id, { who, question, answer: '', at: new Date().toISOString(), test: t.test, failed: true });
    if (turn.kind === 'repeat') return;
    if (turn.kind === 'done') return void await send(says(t, who, question, t.chat.doneLine));

    let answer: string;
    try {
      answer = await Promise.race([
        npcReply({ name: t.name, chat: t.chat, history: turn.recent, question, last: turn.last }).then(r => r.answer),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The AI took too long')), AI_TIMEOUT)),
      ]);
    } catch (e) {
      console.error('[talk] no reply:', (e as Error)?.message);
      await refund(turn.player, turn.since);
      return void await send({ content: `${t.name} didn’t catch that. Try again in a minute.` });
    }

    if (!await send(says(t, who, question, answer))) {
      // The log stays marked failed, with what they would have said. The NPC
      // doesn't remember it, because the player never read it.
      await Promise.all([turn.log.update({ answer }), refund(turn.player, turn.since)]);
      return;
    }
    // Caught here: the outer catch edits the same message, so a failed save
    // would replace the answer the player is already reading.
    await Promise.all([
      turn.log.update({ answer, failed: false }),
      adminFirestore().runTransaction(async tx => {
        const now = (await tx.get(turn.player)).data() as PlayerDoc | undefined;
        if (now) tx.update(turn.player, { recent: [...now.recent, { question, answer }].slice(-NPC_MEMORY) });
      }),
    ]).catch(e => console.error('[talk] answered, but not saved:', (e as Error)?.message));
  } catch (e) {
    console.error('[talk]', e);
    await send({ content: 'Nobody answers. Try again in a minute.' });
  }
}

// ── For the DM, behind requireUser() in actions.ts ──────────────────────────

const idOf = (id: unknown): string => {
  if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) throw new FlowInputError('That page can’t be found.');
  return id;
};

const npcRef = (uid: string, campaignId: unknown, npcId: unknown) =>
  adminFirestore().doc(`users/${uid}/campaigns/${idOf(campaignId)}/npcs/${idOf(npcId)}`);

/** Two campaigns can share a server, and there it is the same command. */
async function talkIn(uid: string, guildId: string): Promise<{ used: boolean; visible: boolean }> {
  const sharing = await adminFirestore().collection(`users/${uid}/campaigns`).where('npcChat.guildId', '==', guildId).get();
  let visible = false;
  for (const c of sharing.docs) {
    if (!(c.data().npcChat as NpcChatPlace).playChannelId) continue;
    visible ||= !(await c.ref.collection('npcs').where('chat.state', '==', 'open').limit(1).get()).empty;
  }
  return { used: !sharing.empty, visible };
}

/**
 * Brings /talk in step with what was just saved: players see it once someone is
 * open. `leftGuildId` is the server the campaign just moved away from.
 */
export async function syncTalk(uid: string, campaignId: unknown, leftGuildId?: unknown): Promise<{ visible: boolean; leftBehind: boolean }> {
  const db = adminFirestore();
  const place = (await db.doc(`users/${uid}/campaigns/${idOf(campaignId)}`).get()).data()?.npcChat as NpcChatPlace | undefined;
  if (!place) throw new FlowInputError('Choose the Discord channels first.');
  let leftBehind = false;
  if (typeof leftGuildId === 'string' && /^\d{1,25}$/.test(leftGuildId) && leftGuildId !== place.guildId) {
    try {
      const old = await talkIn(uid, leftGuildId);
      if (old.used) await registerTalk(leftGuildId, old.visible, NPC_CHAT_MAX.question);
      else await removeTalk(leftGuildId);
    } catch (e) {
      // The bot may have been taken out of the old server. The new one still has to work.
      console.error('[talk] could not tidy the old server:', (e as Error)?.message);
      leftBehind = true;
    }
  }
  const { visible } = await talkIn(uid, place.guildId);
  await registerTalk(place.guildId, visible, NPC_CHAT_MAX.question);
  return { visible, leftBehind };
}

export async function readChatLog(uid: string, campaignId: unknown, npcId: unknown): Promise<NpcChatLogEntry[]> {
  const snap = await npcRef(uid, campaignId, npcId).collection('chatLog').orderBy('at', 'desc').limit(100).get();
  return snap.docs.map(d => ({ ...(d.data() as Omit<NpcChatLogEntry, 'id'>), id: d.id }));
}

/** Everyone gets their replies back and the NPC forgets them. The log stays. */
export async function resetChat(uid: string, campaignId: unknown, npcId: unknown): Promise<{ reset: true }> {
  const ref = npcRef(uid, campaignId, npcId);
  const players = await ref.collection('chatPlayers').limit(400).get();
  const batch = adminFirestore().batch();
  players.docs.forEach(d => batch.delete(d.ref));
  batch.delete(ref.collection('chatTotals').doc('day'));
  await batch.commit();
  return { reset: true };
}
