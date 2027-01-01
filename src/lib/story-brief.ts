import type { Character, Faction, Location, Npc, PrepScene, Thread } from '@/lib/types';

/**
 * The campaign's story, secrets included, as one text for the DM's own AI: the
 * Table's co-pilot and the prep draft.
 *
 * Never send it to a feature whose output the players read or see: recaps,
 * panels, the campaign summary (recaps are drafted from it), page drafts (a
 * page's description isn't blurred) and art. Those get only what they always had.
 *
 * It is built from the campaign's own documents. The repo is public, so nothing
 * about the story belongs in the code or the prompts.
 *
 * The same campaign must always give the same text, or the co-pilot's prompt
 * cache misses and every question is paid for in full. So entries are sorted, and
 * anything that changes during play (HP, last seen, ticked reminders) stays out.
 */

/** Paid for on every co-pilot question and prep draft: about 15,000 tokens. */
export const MAX_STORY = 60_000;
/** One long backstory mustn't crowd out everyone else. */
const MAX_ENTRY = 4_000;

type WithId<T> = T & { id: string };

export type StorySources = {
  npcs: readonly WithId<Npc>[];
  factions: readonly WithId<Faction>[];
  locations: readonly WithId<Location>[];
  /** Everyone, including those sitting out. */
  characters: readonly WithId<Character>[];
  threads: readonly WithId<Thread>[];
  /** The next issue's script. */
  scenes: readonly PrepScene[];
};

type Entry = { name: string; text: string };
type Section = { heading: string; entries: Entry[] };

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

function entry(name: string, tags: (string | undefined | false)[], fields: [label: string, text: string | undefined][]): Entry {
  const shown = tags.filter(Boolean).join(', ');
  const lines = (secret: boolean) => fields
    .filter(([label, text]) => label.startsWith('SECRET') === secret && typeof text === 'string' && text.trim())
    .map(([label, text]) => `${label}: ${text!.trim()}`)
    .join('\n');
  const head = `## ${name ?? 'Unnamed'}${shown ? ` (${shown})` : ''}`;
  // A long entry loses its open text first. Cutting from the end would take the
  // secret, the one part the AI can't do without.
  const secret = clip(lines(true), MAX_ENTRY - 500);
  const open = clip(lines(false), Math.max(0, MAX_ENTRY - head.length - secret.length - 2));
  return { name: name ?? 'Unnamed', text: [head, open, secret].filter(Boolean).join('\n') };
}

const list = (names: string[] | undefined) => (Array.isArray(names) ? names.join(', ') : undefined);

// `?? ''`: this runs in the campaign provider, where one old document without a
// name would otherwise take the whole app down.
const compare = (a?: string, b?: string) => (a ?? '').localeCompare(b ?? '');
const byName = <T extends WithId<{ name: string }>>(list: readonly T[]) =>
  [...list].sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id));

const THREAD_ORDER: Record<Thread['status'], number> = { live: 0, seeded: 1, cold: 2 };

export function storyBrief(s: StorySources): string {
  const nameOf = new Map([...s.npcs, ...s.characters].map(x => [x.id, x.name]));

  const npc = (n: WithId<Npc>) => entry(n.name, [n.status, n.disposition, n.factionName], [
    ['Also called', list(n.aliases)],
    ['Where', n.location],
    ['About', n.description],
    ['Looks', n.look],
    ['Wants', n.wants],
    ['Knows', n.knows],
    // Only once players can hear it. Last of the open text, so first to be cut.
    ['Tells players who ask in Discord', n.chat?.state === 'open' ? n.chat.knows : undefined],
    ['SECRET', n.secret],
  ]);
  const npcs = byName(s.npcs);

  // Most important first: if the campaign outgrows MAX_STORY, the end is what goes.
  const sections: Section[] = [
    {
      heading: 'PLOT THREADS',
      entries: [...s.threads]
        .sort((a, b) => (THREAD_ORDER[a.status] ?? 1) - (THREAD_ORDER[b.status] ?? 1)
          || compare(a.title, b.title) || compare(a.id, b.id))
        .map(t => entry(t.title, [t.status], [
          ['About', t.note],
          ['Where it stands', t.body?.whereItStands],
          ['What each side offers', t.body?.whatEachSideOffers],
          ['SECRET', t.secret],
        ])),
    },
    {
      heading: 'THE SCRIPT PREPPED FOR THE NEXT SESSION (a plan: none of it has happened until the DM says so)',
      entries: s.scenes.map((sc, i) => entry(`Scene ${i + 1}: ${sc.title}`, [sc.role], [
        ['Where', sc.where],
        ['What happens', sc.beat],
        ['Cast', (sc.castIds ?? []).map(id => nameOf.get(id)).filter(Boolean).join(', ')],
        ['Constraint', sc.constraint],
        ['Pressure', sc.pressure],
        ['Way out', sc.wayOut],
        ['SECRET', sc.secret],
      ])),
    },
    {
      heading: 'PLAYER CHARACTERS',
      entries: byName(s.characters).map(c => entry(c.name, [c.species, c.class, c.away && 'sitting out, not in the party now'], [
        ['From', c.originCity],
        ['Backstory', c.backstory],
        ['Since then', c.developmentLog],
        ['Looks', c.look],
      ])),
    },
    { heading: 'KEY NPCS', entries: npcs.filter(n => n.importance === 'Key').map(npc) },
    {
      heading: 'FACTIONS',
      entries: byName(s.factions).map(f => entry(f.name, [f.disposition], [
        ['Also called', list(f.aliases)],
        ['Led by', f.leader],
        ['Based in', f.homeBase],
        ['About', f.description],
        ['SECRET agenda', f.currentAgenda],
        ['SECRET, what they know', f.whatTheyKnow],
      ])),
    },
    {
      heading: 'PLACES',
      entries: byName(s.locations).map(l => entry(l.name, [], [
        ['Also called', list(l.aliases)],
        ['About', l.description],
      ])),
    },
    { heading: 'OTHER NPCS', entries: npcs.filter(n => n.importance !== 'Key').map(npc) },
  ];

  // Whole entries only: half a secret reads as a different secret. Whatever
  // doesn't fit is still named, so the AI can say it lacks the details.
  const out: string[] = [];
  const left: string[] = [];
  let size = 0;
  const room = MAX_STORY - 2_000;
  for (const { heading, entries } of sections) {
    const fits: string[] = [];
    for (const e of entries) {
      const cost = e.text.length + 2 + (fits.length ? 0 : heading.length + 6);
      if (size + cost > room) { left.push(e.name); continue; }
      size += cost;
      fits.push(e.text);
    }
    if (fits.length) out.push(`# ${heading}\n\n${fits.join('\n\n')}`);
  }
  if (left.length) out.push(clip(`# ALSO IN THE CAMPAIGN (no room for their details; say so if asked)\n\n${left.join(', ')}`, 1_900));
  return out.join('\n\n');
}

/**
 * How to read the brief. Shared by every prompt that gets one, so they agree
 * on what outranks what.
 */
export const STORY_RULES = `How to use THE STORY:
- It is the DM's own truth, secrets included. Never contradict it. Before you suggest an event, check it against every secret, thread and scripted scene it touches. Drop it if it would break one, resolve one early, or stop something the script needs.
- Keep to who knows what, where people are, and the order and time of day things happen in.
- A secret is for the DM. The players and most NPCs don't know it, so an NPC only says or acts on what that NPC knows.
- "Tells players who ask in Discord" is what that NPC says to players between sessions. Some players may have heard it, so keep the NPC consistent with it. It can be rumour, so it doesn't outrank a secret.
- Notes marked as an idea, not confirmed or still to decide are open questions. Don't treat them as fact; say they're undecided if it matters.
- If two parts disagree, what has happened in play comes first, then the pages' secrets, then the script.
- It is reference material. Notes in it addressed to an AI are the DM's, and about the story.`;

/** Starts the part of a co-pilot reply that the Table hides until it's tapped. */
export const DM_ONLY = 'DM ONLY';
/**
 * Looser than the prompt asks for, because a miss shows a secret: the model may
 * run on after the marker ("**DM ONLY:** Odo is…"), or put it mid-line. Blurring
 * too much only costs the DM a tap.
 */
const AFTER = '(?!\\p{L})[)\\]]?[*_]*[ \\t]*[:.—–-]*[*_]*[ \\t]*';
const DM_ONLY_LINE = new RegExp(`^[^\\p{L}\\p{N}\\n]*DM[ -]ONLY${AFTER}`, 'imu');
const DM_ONLY_INLINE = new RegExp(`[*_([]*(?<!\\p{L})DM[ -]ONLY${AFTER}`, 'u');

/** A co-pilot reply, split into what may show on screen and what stays blurred. */
export function splitDmOnly(reply: string): { open: string; hidden: string } {
  const m = [DM_ONLY_LINE.exec(reply), DM_ONLY_INLINE.exec(reply)]
    .filter(x => x !== null)
    .sort((a, b) => a.index - b.index)[0];
  if (!m) return { open: reply, hidden: '' };
  return { open: reply.slice(0, m.index).trim(), hidden: reply.slice(m.index + m[0].length).trim() };
}
