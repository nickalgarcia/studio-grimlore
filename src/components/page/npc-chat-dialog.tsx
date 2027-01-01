'use client';

import * as React from 'react';
import { collection, doc } from 'firebase/firestore';
import { Loader2 } from 'lucide-react';
import { getDiscordServers, getNpcChatLog, resetNpcChat, syncTalkCommand, tryNpcReply } from '@/app/actions';
import { useCampaign } from '@/components/campaign/campaign-provider';
import { Markdown } from '@/components/markdown';
import { MonoLabel } from '@/components/shared/section-header';
import { SpoilerReview, useSpoilerReview } from '@/components/shared/spoiler-review';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { idTokenFor, useCollection, useEntityWriter, useFirestore, useMemoFirebase, useUser, type WithId } from '@/firebase';
import { updateDocumentNonBlocking } from '@/firebase/non-blocking-updates';
import { useToast } from '@/hooks/use-toast';
import {
  NPC_CHAT_DEFAULTS, NPC_CHAT_MAX, NPC_DAILY_REPLIES, NPC_MEMORY, NpcChatSchema,
  type DiscordServer, type NpcChat, type NpcChatLogEntry, type NpcChatPlace, type NpcChatState, type NpcExchange,
} from '@/lib/npc-chat';
import type { Campaign, Npc, SessionPrepState } from '@/lib/types';
import { cn } from '@/lib/utils';

const quiet = 'h-10 px-4 inline-flex items-center gap-2 border-[1.5px] border-line2 font-mono font-bold text-[12px] tracking-[0.14em] hover:border-ink disabled:opacity-50';
const small = 'tap font-mono font-bold text-[12px] tracking-[0.14em] hover:text-spot disabled:opacity-50';
const field = 'w-full bg-panel border-[1.5px] border-line2 px-3 py-2 text-[17px] leading-[1.5] outline-none focus:border-ink';
const box = 'border-[1.5px] border-line2 p-4 flex flex-col gap-3 min-w-0';

const STATES: { value: NpcChatState; label: string; note: (p: NpcChatPlace | undefined) => string }[] = [
  { value: 'off', label: 'Off', note: () => 'Nobody can talk to them in Discord.' },
  { value: 'test', label: 'Testing', note: p => `Only in ${p ? `#${p.testChannelName}` : 'your private channel'}. Players don’t see /talk.` },
  { value: 'open', label: 'Open to players', note: p => (p?.playChannelName ? `In #${p.playChannelName} too.` : 'Choose the players’ channel first.') },
];

export function NpcChatButton({ npc, className }: { npc: WithId<Npc>; className: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        DISCORD CHAT{npc.chat && npc.chat.state !== 'off' ? ` · ${npc.chat.state === 'open' ? 'OPEN' : 'TESTING'}` : ''}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90dvh] overflow-y-auto">
          {/* Mounted only while open, so the extra listeners are too. */}
          <NpcChatForm npc={npc} onClose={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function NpcChatForm({ npc, onClose }: { npc: WithId<Npc>; onClose: () => void }) {
  const { activeCampaign, codex, issues } = useCampaign();
  const { user } = useUser();
  const { toast } = useToast();
  const firestore = useFirestore();
  const write = useEntityWriter(activeCampaign?.id);
  // The description is what the players can read on the DM's screen, so it is
  // the one field safe to start from. The hidden ones are never copied in.
  const [chat, setChat] = React.useState<NpcChat>(() => ({
    ...NPC_CHAT_DEFAULTS, persona: npc.description?.trim().slice(0, NPC_CHAT_MAX.persona) ?? '', ...npc.chat,
  }));
  const [saving, setSaving] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const edit = (change: Partial<NpcChat>) => { setChat(c => ({ ...c, ...change })); setProblem(null); };
  const place = activeCampaign?.npcChat;

  const prepsRef = useMemoFirebase(() => {
    if (!user || !activeCampaign) return null;
    return collection(firestore, 'users', user.uid, 'campaigns', activeCampaign.id, 'sessionPrep');
  }, [user, firestore, activeCampaign?.id]);
  const { data: preps } = useCollection<SessionPrepState>(prepsRef);
  const playedScenes = React.useMemo(
    () => (preps ?? []).filter(p => p.id !== 'current').flatMap(p => p.prep?.scenes ?? []),
    [preps],
  );
  const review = useSpoilerReview({
    texts: [chat.persona, chat.knows, chat.doneLine],
    speaker: npc.name,
    playedScenes,
    earlierIssues: issues,
    incomplete: !preps || !codex.raw.sessions,
  });

  const parsed = NpcChatSchema.safeParse(chat);
  const fault = !parsed.success ? parsed.error.errors[0]?.message ?? 'Something above isn’t filled in.'
    : chat.state !== 'off' && !place ? 'Choose the Discord channels first.'
      : chat.state === 'open' && !place?.playChannelId ? 'Choose the players’ channel first.'
        : null;
  // A test stays in the DM's own channel, so only opening waits for the tick.
  const held = chat.state === 'open' && !review.ok;

  const save = async () => {
    if (saving || !activeCampaign || !parsed.success || fault || held) return;
    setSaving(true);
    setProblem(null);
    try {
      await write('npc', npc.id, { chat: parsed.data });
      // The bot reads the saved settings each time, so they already count. This only shows or hides the command.
      if (place) {
        const { error } = await syncTalkCommand(await idTokenFor(user), activeCampaign.id);
        if (error) { setProblem(`Saved, but /talk in Discord wasn’t updated. ${error}`); return; }
      }
      toast({ title: `${npc.name}’s chat saved` });
    } catch {
      setProblem('The connection dropped. Save again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <MonoLabel className="text-mute">Discord chat</MonoLabel>
        <DialogTitle>{npc.name}</DialogTitle>
        <DialogDescription>
          Players type /talk and the AI answers as {npc.name}. It knows only what’s in the first two boxes, and a player can
          get anything in them out of it. Keep secrets off this page.
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-3 min-w-0">
        <TextBox label="Who they are and how they talk" value={chat.persona} max={NPC_CHAT_MAX.persona} rows={5} disabled={saving} onChange={persona => edit({ persona })} />
        <TextBox
          label="What they can tell players"
          value={chat.knows}
          max={NPC_CHAT_MAX.knows}
          rows={8}
          disabled={saving}
          placeholder="One fact or rumour a line. Asked about anything else, they don’t know."
          onChange={knows => edit({ knows })}
        />
        <div className="grid sm:grid-cols-2 gap-3">
          <NumberBox label="Replies for each player" value={chat.replies} max={NPC_CHAT_MAX.replies} disabled={saving} onChange={replies => edit({ replies })} />
          <NumberBox label="Hours until they can talk again" value={chat.hours} max={NPC_CHAT_MAX.hours} disabled={saving} onChange={hours => edit({ hours })} />
        </div>
        <TextBox label="When they’ve run out of things to say" value={chat.doneLine} max={NPC_CHAT_MAX.doneLine} rows={2} disabled={saving} onChange={doneLine => edit({ doneLine })} />
        <p className="text-[15px] text-mute">
          That line is sent without the AI, so it costs nothing. {npc.name} also stops for everyone after {NPC_DAILY_REPLIES} replies in 24 hours.
        </p>
      </div>

      <SpoilerReview review={review} disabled={saving} />

      <TryIt npc={npc} chat={chat} ready={parsed.success} />

      {activeCampaign && <Channels campaign={activeCampaign} disabled={saving} />}

      <fieldset className={box} disabled={saving}>
        <legend className="sr-only">Who can talk to them</legend>
        {STATES.map(s => (
          <label key={s.value} className="flex items-start gap-3 text-[16px] cursor-pointer">
            <input type="radio" name="npc-chat-state" checked={chat.state === s.value} onChange={() => edit({ state: s.value })} className="mt-1.5 accent-[hsl(var(--spot))]" />
            <span><strong>{s.label}.</strong> {s.note(place)}</span>
          </label>
        ))}
      </fieldset>

      {activeCampaign && <Conversations campaignId={activeCampaign.id} npcId={npc.id} />}

      <p role="alert" className={cn('text-[16px] text-spot', !(problem || fault || held) && 'hidden')}>
        {problem ?? fault ?? 'Tick the box under the spoiler check before you open this to players.'}
      </p>
      <div className="flex flex-wrap gap-2 justify-end">
        <button type="button" onClick={onClose} disabled={saving} className={quiet}>CLOSE</button>
        <button
          type="button"
          onClick={save}
          disabled={saving || !!fault || held}
          className="h-10 px-5 inline-flex items-center gap-2 bg-spot text-spot-on font-headline font-black text-[18px] uppercase disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Save
        </button>
      </div>
    </>
  );
}

function TextBox({ label, value, max, rows, disabled, placeholder, onChange }: {
  label: string; value: string; max: number; rows: number; disabled: boolean; placeholder?: string; onChange: (v: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="flex justify-between gap-3">
        <MonoLabel className="text-mute">{label}</MonoLabel>
        <MonoLabel className="text-mute">{value.length.toLocaleString('en-US')} / {max.toLocaleString('en-US')}</MonoLabel>
      </span>
      <textarea value={value} onChange={e => onChange(e.target.value)} maxLength={max} rows={rows} disabled={disabled} placeholder={placeholder} className={cn(field, 'resize-y')} />
    </label>
  );
}

function NumberBox({ label, value, max, disabled, onChange }: {
  label: string; value: number; max: number; disabled: boolean; onChange: (v: number) => void;
}) {
  // Text, so the box can be empty while a new number is typed.
  const [text, setText] = React.useState(String(value));
  const settle = () => {
    const n = Math.min(max, Math.max(1, Math.round(Number(text)) || 1));
    setText(String(n));
    onChange(n);
  };
  return (
    <label className="flex flex-col gap-1">
      <MonoLabel className="text-mute">{label} · 1 to {max}</MonoLabel>
      <input
        type="number" inputMode="numeric" min={1} max={max} value={text} disabled={disabled} className={field}
        onChange={e => { setText(e.target.value); const n = Number(e.target.value); if (Number.isInteger(n) && n >= 1 && n <= max) onChange(n); }}
        onBlur={settle}
      />
    </label>
  );
}

/** A talk with the NPC as the boxes stand, saved or not. Uses the AI, but not Discord. */
function TryIt({ npc, chat, ready }: { npc: WithId<Npc>; chat: NpcChat; ready: boolean }) {
  const { user } = useUser();
  const [said, setSaid] = React.useState<(NpcExchange & { free?: boolean })[]>([]);
  const [text, setText] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const used = said.filter(s => !s.free).length;

  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    const question = text.trim();
    if (!question || busy || !ready) return;
    if (used >= chat.replies) {
      setSaid(s => [...s, { question, answer: chat.doneLine, free: true }]);
      setText('');
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const { data, error } = await tryNpcReply(await idTokenFor(user), {
        name: npc.name,
        chat,
        history: said.filter(s => !s.free).map(({ question: q, answer }) => ({ question: q, answer })).slice(-NPC_MEMORY),
        question,
        last: used + 1 >= chat.replies,
      });
      if (!data) { setProblem(error ?? 'They didn’t answer.'); return; }
      setSaid(s => [...s, { question, answer: data.answer }]);
      setText('');
    } catch {
      setProblem('The connection dropped. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Try it here" className={box}>
      <div className="flex justify-between gap-3">
        <MonoLabel className="text-holo">Try it here</MonoLabel>
        <span className="flex gap-4">
          <MonoLabel className="text-mute">{Math.min(used, chat.replies)} / {chat.replies} replies</MonoLabel>
          {said.length > 0 && <button type="button" disabled={busy} onClick={() => setSaid([])} className={small}>START OVER</button>}
        </span>
      </div>
      {said.length > 0 && (
        <ol className="flex flex-col gap-3 max-h-[300px] overflow-y-auto" aria-live="polite">
          {said.map((s, i) => <Exchange key={i} who="You" name={npc.name} {...s} note={s.free ? 'NO AI USED' : undefined} />)}
        </ol>
      )}
      <form onSubmit={ask} className="flex gap-2">
        <input
          aria-label={`Say something to ${npc.name}`}
          value={text}
          onChange={e => setText(e.target.value)}
          maxLength={NPC_CHAT_MAX.question}
          placeholder={`Say something to ${npc.name}`}
          className={cn(field, 'min-w-0 flex-1')}
        />
        <button type="submit" disabled={busy || !ready || !text.trim()} className={quiet}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}SAY IT
        </button>
      </form>
      {problem && <p role="alert" className="text-[16px] text-spot">{problem}</p>}
    </section>
  );
}

function Exchange({ who, name, question, answer, note }: NpcExchange & { who: string; name: string; note?: string }) {
  return (
    <li className="flex flex-col gap-1 text-[16px] [overflow-wrap:anywhere]">
      <span className="text-mute"><strong>{who}:</strong> {question}</span>
      <div><strong>{name}:</strong> <Markdown content={answer || '(no answer)'} /></div>
      {note && <MonoLabel className="text-mute">{note}</MonoLabel>}
    </li>
  );
}

/** Which server and channels /talk works in. One choice for the whole campaign. */
function Channels({ campaign, disabled }: { campaign: WithId<Campaign>; disabled: boolean }) {
  const { user } = useUser();
  const firestore = useFirestore();
  const [found, setFound] = React.useState<{ servers: DiscordServer[]; inviteUrl: string } | null>(null);
  const [serverId, setServerId] = React.useState('');
  const [testId, setTestId] = React.useState('');
  const [playId, setPlayId] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const place = campaign.npcChat;

  const load = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const { data, error } = await getDiscordServers(await idTokenFor(user));
      if (!data) { setProblem(error ?? 'Could not ask Discord.'); return; }
      const server = data.servers.find(s => s.id === place?.guildId) ?? data.servers[0];
      const has = (id?: string) => (server?.channels.some(c => c.id === id) ? id! : '');
      setServerId(server?.id ?? '');
      setTestId(has(place?.testChannelId));
      setPlayId(has(place?.playChannelId));
      setFound(data);
    } catch {
      setProblem('The connection dropped. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const server = found?.servers.find(s => s.id === serverId);
  const test = server?.channels.find(c => c.id === testId);
  const play = server?.channels.find(c => c.id === playId);

  const use = async () => {
    if (!user || !server || !test) return;
    const npcChat: NpcChatPlace = {
      guildId: server.id, guildName: server.name, testChannelId: test.id, testChannelName: test.name,
      ...(play ? { playChannelId: play.id, playChannelName: play.name } : {}),
    };
    const left = place && place.guildId !== server.id ? place : undefined;
    setBusy(true);
    setProblem(null);
    try {
      await updateDocumentNonBlocking(doc(firestore, 'users', user.uid, 'campaigns', campaign.id), { npcChat });
      setFound(null);
      // /talk belongs to a server, so a new one doesn't have it yet, and
      // whether players see it depends on their channel.
      const { data, error } = await syncTalkCommand(await idTokenFor(user), campaign.id, left?.guildId);
      if (error) setProblem(`Channels saved, but /talk in Discord wasn’t updated. ${error}`);
      else if (data?.leftBehind) setProblem(`Channels saved. ${left?.guildName} may still show /talk, but nobody answers there.`);
    } catch {
      setProblem('The connection dropped. Choose the channels again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Discord channels" className={box}>
      <div className="flex flex-wrap justify-between gap-x-5 gap-y-2">
        <MonoLabel>Where in Discord</MonoLabel>
        <button type="button" disabled={busy || disabled} onClick={found ? () => setFound(null) : load} className={small}>
          {busy ? 'ASKING DISCORD…' : found ? 'CANCEL' : place ? 'CHANGE' : 'CHOOSE CHANNELS'}
        </button>
      </div>
      {!found && (
        <p className="text-[16px]">
          {place
            ? <>In <strong>{place.guildName}</strong>: you test in #{place.testChannelName}, players talk in {place.playChannelName ? `#${place.playChannelName}` : 'no channel yet'}. All of {campaign.name}’s NPCs use these.</>
            : 'Not connected yet. You can still try them out above.'}
        </p>
      )}
      {found && found.servers.length === 0 && <p className="text-[16px]">The bot isn’t in any server yet.</p>}
      {found && server && (
        <div className="grid sm:grid-cols-3 gap-3">
          <Select label="Server" value={serverId} onChange={id => { setServerId(id); setTestId(''); setPlayId(''); }} options={found.servers.map(s => ({ id: s.id, label: s.name }))} />
          <Select label="You test in" value={testId} onChange={setTestId} empty="Choose" options={server.channels.map(c => ({ id: c.id, label: `#${c.name}${c.isPrivate ? ' · private' : ''}` }))} />
          <Select label="Players talk in" value={playId} onChange={setPlayId} empty="Not yet" options={server.channels.filter(c => c.id !== testId).map(c => ({ id: c.id, label: `#${c.name}` }))} />
        </div>
      )}
      {test && !test.isPrivate && <p className="text-[16px] text-spot">#{test.name} doesn’t look private, so players may see your tests there.</p>}
      {found && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {server && <button type="button" onClick={use} disabled={busy || !test || testId === playId} className={quiet}>USE THESE CHANNELS</button>}
          <a href={found.inviteUrl} target="_blank" rel="noreferrer" className="underline text-[16px] hover:text-spot">Add the bot to a server</a>
        </div>
      )}
      {problem && <p role="alert" className="text-[16px] text-spot">{problem}</p>}
    </section>
  );
}

function Select({ label, value, onChange, options, empty }: {
  label: string; value: string; onChange: (id: string) => void; options: { id: string; label: string }[]; empty?: string;
}) {
  return (
    <label className="flex flex-col gap-1 min-w-0">
      <MonoLabel className="text-mute">{label}</MonoLabel>
      <select value={value} onChange={e => onChange(e.target.value)} className="h-[42px] w-full bg-panel border-[1.5px] border-line2 px-2 text-[16px] outline-none focus:border-ink">
        {empty && <option value="">{empty}</option>}
        {options.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  );
}

/** What was said in Discord, newest first. Loaded when asked for: only the server can read it. */
function Conversations({ campaignId, npcId }: { campaignId: string; npcId: string }) {
  const { user } = useUser();
  const { codex } = useCampaign();
  const { toast } = useToast();
  const [log, setLog] = React.useState<NpcChatLogEntry[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const name = codex.raw.npcs?.find(n => n.id === npcId)?.name ?? 'NPC';

  const run = async (what: 'load' | 'reset') => {
    setBusy(true);
    setProblem(null);
    try {
      const token = await idTokenFor(user);
      if (what === 'reset') {
        const { error } = await resetNpcChat(token, campaignId, npcId);
        if (error) setProblem(error);
        else toast({ title: 'Everyone can talk again', description: `${name} has forgotten what was said. The record here stays.` });
        return;
      }
      const { data, error } = await getNpcChatLog(token, campaignId, npcId);
      if (data) setLog(data); else setProblem(error);
    } catch {
      setProblem('The connection dropped. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Conversations" className={box}>
      <div className="flex flex-wrap justify-between gap-x-5 gap-y-2">
        <MonoLabel>Conversations in Discord</MonoLabel>
        <span className="flex gap-5">
          <button type="button" disabled={busy} onClick={() => run('load')} className={small}>{busy ? 'ONE MOMENT…' : log ? 'REFRESH' : 'READ THEM'}</button>
          <button type="button" disabled={busy} onClick={() => run('reset')} className={small}>RESET REPLIES</button>
        </span>
      </div>
      {log?.length === 0 && <p className="text-[16px] text-mute">Nobody has talked to them yet.</p>}
      {log && log.length > 0 && (
        <ol className="flex flex-col gap-4 max-h-[360px] overflow-y-auto">
          {log.map(l => (
            <Exchange
              key={l.id} who={l.who} name={name} question={l.question} answer={l.answer}
              note={[new Date(l.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }), l.test && 'TEST', l.failed && 'NO REPLY SENT'].filter(Boolean).join(' · ')}
            />
          ))}
        </ol>
      )}
      {problem && <p role="alert" className="text-[16px] text-spot">{problem}</p>}
    </section>
  );
}
