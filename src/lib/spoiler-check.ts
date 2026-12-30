import type { Character, Faction, Location, Npc, PrepScene, Scene, Session, Thread } from '@/lib/types';
import { recapOf } from '@/lib/issues';

/**
 * Before a recap goes to the players: which of its sentences come close to
 * something the app keeps hidden?
 *
 * A word match, not a reading of the text. It finds a secret told in roughly
 * the words it was written down in; one told in entirely different words gets
 * past it. That is why the DM still reads the post before it goes, and why the
 * dialog never says a recap is safe.
 *
 * "Hidden" means what the app blurs (see components/shared/reveal.tsx), plus
 * everything written for the next issue's scenes, blurred or not. If a field
 * starts being blurred, add it here.
 */

/** `label` is shown on screen, so it names where the secret lives and never quotes it. */
export type HiddenText = { label: string; owner: string; text: string };

export type SpoilerFlag = { sentence: string; labels: string[] };

type Named = { name: string; aliases?: string[] };

export type SpoilerSources = {
  npcs: readonly Npc[];
  factions: readonly Faction[];
  threads: readonly Thread[];
  characters: readonly Character[];
  locations: readonly Location[];
  scenes: readonly Scene[];
  /** This issue's prep, archived at END SESSION. */
  playedScenes: readonly PrepScene[];
  /** The next issue's prep: nothing in it has happened yet. */
  nextScenes: readonly PrepScene[];
  /** Issues before this one: what the players have already read. */
  earlierIssues: readonly Pick<Session, 'title' | 'logline' | 'recap' | 'summary'>[];
};

function hiddenTexts(s: SpoilerSources): HiddenText[] {
  const out: HiddenText[] = [];
  const add = (owner: string, what: string, text: string | undefined) => {
    if (text?.trim()) out.push({ label: `${owner} · ${what}`, owner, text });
  };
  for (const n of s.npcs) {
    add(n.name, 'secret', n.secret);
    add(n.name, 'wants', n.wants);
    add(n.name, 'knows', n.knows);
    add(n.name, 'look', n.look);
  }
  for (const f of s.factions) {
    add(f.name, 'agenda', f.currentAgenda);
    add(f.name, 'what they know', f.whatTheyKnow);
  }
  for (const t of s.threads) add(t.title, 'secret', t.secret);
  for (const sc of s.scenes) add(sc.name, 'scene secret', sc.secret);
  for (const sc of s.playedScenes) add(sc.title, 'scene secret', sc.secret);
  for (const sc of s.nextScenes) {
    add(sc.title, 'scene secret', sc.secret);
    add(sc.title, 'next issue', sc.beat);
    add(sc.title, 'next issue’s constraint', sc.constraint);
    add(sc.title, 'next issue’s pressure', sc.pressure);
    add(sc.title, 'next issue’s way out', sc.wayOut);
  }
  return out;
}

/** Text the players may have seen: page descriptions show on the DM's screen unblurred. */
function openTexts(s: SpoilerSources): string[] {
  return [
    ...s.npcs.map(n => n.description),
    ...s.factions.map(f => f.description),
    ...s.locations.map(l => l.description),
    ...s.characters.map(c => c.backstory),
    ...s.earlierIssues.flatMap(i => [i.title, i.logline, recapOf(i)]),
  ].filter((t): t is string => !!t);
}

const STOP = new Set((
  'a about above after again against all almost along already also always am among an and another any anyone anything are around as at away '
  + 'back be became because become been before began behind being below beside best better between both but by came can cannot come comes could '
  + 'did do does done down during each either else end enough even ever every everyone everything few first five for found four from gave get gets '
  + 'give given go goes going gone good got had has have he hear heard her here hers herself him himself his how however i if in inside into is it '
  + 'its itself just keep keeps kept knew know known knows last least left less let like little long look looked looks made make makes making many '
  + 'may me might mine more most much must my near need never new next no none nor not nothing now of off often old on once one only onto or other '
  + 'others our ours out outside over own party perhaps put quite rather said same saw say says see seen she should since so some someone something '
  + 'soon still such take taken takes tell tells than that the their theirs them themselves then there these they thing things think this those '
  + 'though three through till to together told too took toward towards two under until up upon us use used very want wanted wants was way we well '
  + 'went were what when where whether which while who whom whose why will with within without would yet you your yours'
).split(' '));

/** Crude on purpose: "poisoned", "poisons" and "poisoning" only have to meet in the middle. */
function stem(w: string): string {
  let s = w;
  if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && (s.endsWith('ed') || s.endsWith('es'))) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  if (s.length > 4 && s.endsWith('e')) s = s.slice(0, -1);
  if (s.length > 3 && s[s.length - 1] === s[s.length - 2]) s = s.slice(0, -1);
  return s.endsWith('y') ? `${s.slice(0, -1)}i` : s;
}

function words(text: string): Set<string> {
  const plain = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]s\b/g, '');
  return new Set((plain.match(/[\p{L}\p{N}]+/gu) ?? []).filter(w => w.length > 2 && !STOP.has(w)).map(stem));
}

function sentences(text: string): string[] {
  return text.split(/\n+|(?<=[.!?…]["”’')\]]*)\s+/).map(s => s.trim()).filter(Boolean);
}

// Shared by too many names to say who is meant: "Lady Mara" is not Lady Verrin.
const TITLES = new Set([...words(
  'Lady Lord Sir Dame King Queen Prince Princess Duke Duchess Baron Baroness Count Countess Captain General Commander '
  + 'Master Mistress Mister Miss Doctor Father Mother Brother Sister Saint High Old Young Great',
)]);

/** The bare words of a text, spaced so that ` odo ` can be looked for whole. */
const phrase = (text: string) => ` ${(text.normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')} `;
const wording = (text: string) => phrase(text).toLowerCase();

/** Entity (as an index into `named`) → the names in the text that could mean it. */
type Mentions = Map<number, Set<string>>;

/** Finds which entities a text names. */
function nameFinder(named: readonly Named[]): (text: string) => Mentions {
  const full = new Map<string, Set<number>>();
  const parts = new Map<string, Set<number>>();
  const put = (map: Map<string, Set<number>>, key: string, i: number) => map.set(key, (map.get(key) ?? new Set()).add(i));
  named.forEach((n, i) => {
    for (const name of [n.name, ...(n.aliases ?? [])]) {
      const form = phrase(name).replace(/^ the (?=\S)/i, ' ');
      if (!form.trim()) continue;
      // "Will" is also a word, so a name like that has to match its capitals.
      put(full, words(name).size ? form.toLowerCase() : form, i);
      for (const w of words(name)) if (!TITLES.has(w)) put(parts, w, i);
    }
  });
  // Longest first, and each match is taken out: "House Verrin" isn't also "Verrin".
  const forms = [...full].sort((x, y) => y[0].length - x[0].length);

  return text => {
    const found: Mentions = new Map();
    const add = (ids: Set<number>, key: string) => ids.forEach(i => found.set(i, (found.get(i) ?? new Set()).add(key)));
    let rest = phrase(text);
    let lower = rest.toLowerCase();
    for (const [form, ids] of forms) {
      const at = form === form.toLowerCase() ? lower : rest;
      if (!at.includes(form)) continue;
      add(ids, form);
      for (let k = at.indexOf(form); k !== -1; k = (form === form.toLowerCase() ? lower : rest).indexOf(form)) {
        rest = `${rest.slice(0, k)} | ${rest.slice(k + form.length)}`;
        lower = `${lower.slice(0, k)} | ${lower.slice(k + form.length)}`;
      }
    }
    // Part of a name ("Verrin") counts only when capitalised, and may mean several.
    for (const w of words((rest.match(/\p{Lu}[\p{L}\p{N}]*/gu) ?? []).join(' '))) {
      const ids = parts.get(w);
      if (ids) add(ids, w);
    }
    return found;
  };
}

/** Two entities under two different names: one shared "Verrin" isn't a pair. */
function bothNamed(m: Mentions, a: number, b: number): boolean {
  const x = m.get(a);
  const y = m.get(b);
  return a !== b && !!x && !!y && new Set([...x, ...y]).size > 1;
}

const pairKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/**
 * A sentence is flagged against one hidden sentence when it repeats it word for
 * word (three words or more), or when they share
 * - a name, plus one word found nowhere in the open text ("Odo", "forged"); or
 * - a name, plus two other words; or
 * - three words, with no name needed; or
 * - two names, counting whose secret it is ("Odo is Lady Verrin"), unless a
 *   sentence in an earlier recap already put those two together.
 *
 * A name alone never counts, or every sentence about an NPC with a secret
 * would be flagged and the DM would learn to tick past them.
 *
 * `speaker` is who the text is from, when it is in someone's own voice. "I need
 * a forged seal" never names Odo, so his name counts as part of every sentence.
 *
 * Reading the campaign is the slow part, so it happens once here; the function
 * returned is cheap enough to run on every keystroke.
 */
export function spoilerChecker(sources: SpoilerSources): (texts: readonly string[], speaker?: string) => SpoilerFlag[] {
  const named: Named[] = [...sources.npcs, ...sources.factions, ...sources.locations, ...sources.characters];
  const names = new Set(named.flatMap(n => [n.name, ...(n.aliases ?? [])]).flatMap(n => [...words(n)]));
  const open = new Set(openTexts(sources).flatMap(t => [...words(t)]));
  const namesIn = nameFinder(named);
  const together = new Set<string>();
  for (const s of sources.earlierIssues.flatMap(i => [i.title, i.logline, recapOf(i)]).flatMap(t => sentences(t ?? ''))) {
    const m = namesIn(s);
    for (const a of m.keys()) for (const b of m.keys()) if (bothNamed(m, a, b)) together.add(pairKey(a, b));
  }
  const hidden = hiddenTexts(sources).flatMap(h => {
    const self = named.findIndex(n => n.name === h.owner);
    const about = self >= 0 ? [self] : [...namesIn(h.owner).keys()];
    const owner = [...words(h.owner)].filter(w => names.has(w));
    return sentences(h.text).map(s => {
      const inside = [...namesIn(s).keys()];
      return { label: h.label, owner, words: words(s), inside, who: [...new Set([...about, ...inside])], wording: wording(s) };
    });
  });

  return (texts, speaker = '') => {
    const flags: SpoilerFlag[] = [];
    // Only the names: "the Forger" after one must not count as a word in every sentence.
    const speakerNames = [...words(speaker)].filter(w => names.has(w));
    const speakerIs = namesIn(speaker);
    for (const sentence of texts.flatMap(sentences)) {
      const mine = new Set([...words(sentence), ...speakerNames]);
      const who = namesIn(sentence);
      for (const [i, as] of speakerIs) who.set(i, new Set([...(who.get(i) ?? []), ...as]));
      const said = wording(sentence);
      const labels = new Set<string>();
      for (const h of hidden) {
        const shared = [...h.words].filter(w => mine.has(w));
        const plain = shared.filter(w => !names.has(w));
        const sharesName = shared.length > plain.length || h.owner.some(w => mine.has(w));
        const needed = !sharesName ? 3 : plain.some(w => !open.has(w)) ? 1 : 2;
        const copied = h.wording.trim().split(' ').length >= 3 && said.includes(h.wording);
        const newPair = h.inside.some(b => h.who.some(a => bothNamed(who, a, b) && !together.has(pairKey(a, b))));
        if (copied || newPair || plain.length >= needed) labels.add(h.label);
      }
      if (labels.size) flags.push({ sentence, labels: [...labels] });
    }
    return flags;
  };
}
