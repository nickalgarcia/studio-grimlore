import type {
  Campaign, Character, Faction, Location, MentionKind, Npc, PrepScene, PrepSceneRole, Rule, SessionPrepState, Thread,
} from '@/lib/types';
import type { MentionTarget } from '@/lib/mentions';
import { nameKey, sharedNameWarning } from '@/lib/roster-import';

/**
 * "Update from Claude": one JSON file, written by Claude after a planning chat,
 * compared with the campaign and applied only where the DM ticks a change.
 *
 * Pure functions only (no Firestore), like `roster-import.ts`; the writes live
 * in `claude-update-write.ts`. The file format is documented for whoever writes
 * the file in `docs/UPDATE-FROM-CLAUDE.md`. Keep the two in step.
 *
 * Unlike the roster import, this one can change existing pages. The rules that
 * keep that safe:
 *   - a field the file leaves out is never touched; only an explicit `null` clears one
 *   - every change to an existing page is listed as before → after with its own tick
 *   - aliases are only ever added
 *   - nothing is deleted
 */

export const UPDATE_FORMAT = 'previously-update';
export const UPDATE_VERSION = 1;

/** One batch, so an update lands whole or not at all. Firestore's limit is 500. */
export const MAX_ITEMS = 400;
const MAX_TEXT = 20_000;

export type UpdateKind = 'campaign' | 'prep' | 'npc' | 'place' | 'faction' | 'party' | 'thread' | 'rule';

export const UPDATE_KIND_LABEL: Record<UpdateKind, string> = {
  campaign: 'Campaign',
  prep: 'Prep for the next issue',
  party: 'Party',
  npc: 'NPCs',
  place: 'Places',
  faction: 'Factions',
  thread: 'Threads',
  rule: 'House rules (shared by all your campaigns)',
};

export const UPDATE_KIND_ORDER: UpdateKind[] = ['campaign', 'prep', 'party', 'npc', 'place', 'faction', 'thread', 'rule'];

/** A name the writer turns into an id, because the page may be created by the same update. */
export type NameRef = { factionNamed: string };

/** A scene as the file gives it: cast by name, resolved to ids when written. */
export type SceneDraft = Omit<PrepScene, 'castIds'> & { cast: string[] };

export type UpdateChange = {
  /** Unique across the plan; what the tick set holds. */
  key: string;
  label: string;
  /** Firestore field path, e.g. `wants` or `body.whereItStands`. */
  path: string;
  before?: string;
  /** Absent when the change clears the field. */
  after?: string;
  /** What to write. `null` clears the field. */
  value: string | number | boolean | string[] | NameRef | SceneDraft[] | null;
  warning?: string;
  /** Starts unticked: it has a consequence the DM should read first. */
  risky?: boolean;
};

export type UpdateItem = {
  key: string;
  kind: UpdateKind;
  name: string;
  /** The page being changed, or null when the update creates it. */
  id: string | null;
  changes: UpdateChange[];
  warnings: string[];
  risky?: boolean;
};

export type UpdatePlan = {
  /** What the file says it is for, shown above the preview. */
  note?: string;
  /** Set when the file names a different campaign from the open one. Nothing starts ticked. */
  otherCampaign?: string;
  /**
   * Set when the file names no campaign at all. Treated like another
   * campaign's file: leaving the name out mustn't skip that check.
   */
  unnamedCampaign?: boolean;
  items: UpdateItem[];
  /** Pages in the file that already match. */
  unchanged: string[];
  /** Things in the file that can't be used, in plain words. */
  problems: string[];
};

export type UpdateContext = {
  campaign: Campaign;
  npcs: readonly Npc[];
  locations: readonly Location[];
  factions: readonly Faction[];
  characters: readonly Character[];
  threads: readonly Thread[];
  rules: readonly Rule[];
  prep: SessionPrepState | null;
  targets: readonly MentionTarget[];
};

// ── Fields ────────────────────────────────────────────────────────────────

type Field = {
  /** Key in the file. */
  key: string;
  label: string;
  /** Firestore path when it isn't `key`. */
  path?: string;
  type: 'text' | 'number' | 'boolean' | 'faction' | readonly string[];
  /** The app expects a value, so `null` is refused. */
  required?: boolean;
};

const DISPOSITIONS = ['Hostile', 'Unfriendly', 'Neutral', 'Friendly', 'Allied'] as const;

type PageUpdateKind = Exclude<UpdateKind, 'campaign' | 'prep'>;

/** Everything the file may set on each kind of page. A key not listed is reported and ignored. */
const FIELDS: Record<PageUpdateKind, Field[]> = {
  npc: [
    { key: 'description', label: 'Description', type: 'text', required: true },
    { key: 'location', label: 'Location', type: 'text' },
    { key: 'status', label: 'Status', type: ['Active', 'Inactive', 'Dead', 'Unknown'], required: true },
    { key: 'importance', label: 'Importance', type: ['Key', 'Minor'], required: true },
    { key: 'disposition', label: 'Disposition', type: DISPOSITIONS },
    { key: 'faction', label: 'Faction', path: 'factionId', type: 'faction' },
    { key: 'wants', label: 'Wants', type: 'text' },
    { key: 'knows', label: 'Knows', type: 'text' },
    { key: 'look', label: 'Look', type: 'text' },
    { key: 'secret', label: 'Secret', type: 'text' },
  ],
  place: [
    { key: 'description', label: 'Description', type: 'text', required: true },
  ],
  faction: [
    { key: 'description', label: 'Description', type: 'text', required: true },
    { key: 'leader', label: 'Leader', type: 'text' },
    { key: 'homeBase', label: 'Home base', type: 'text' },
    { key: 'disposition', label: 'Disposition', type: DISPOSITIONS, required: true },
    { key: 'currentAgenda', label: 'Agenda', type: 'text' },
    { key: 'whatTheyKnow', label: 'What they know', type: 'text' },
  ],
  party: [
    { key: 'species', label: 'Species', type: 'text' },
    { key: 'class', label: 'Class', type: 'text' },
    { key: 'originCity', label: 'Origin', type: 'text' },
    { key: 'backstory', label: 'Backstory', type: 'text', required: true },
    { key: 'developmentLog', label: 'Development log', type: 'text' },
    { key: 'look', label: 'Look', type: 'text' },
    { key: 'maxHp', label: 'Max HP', type: 'number' },
    { key: 'currentHp', label: 'Current HP', type: 'number' },
    { key: 'armorClass', label: 'AC', type: 'number' },
    { key: 'speed', label: 'Speed', type: 'number' },
    { key: 'passivePerception', label: 'Passive perception', type: 'number' },
    { key: 'passiveInvestigation', label: 'Passive investigation', type: 'number' },
    { key: 'passiveInsight', label: 'Passive insight', type: 'number' },
  ],
  thread: [
    { key: 'note', label: 'Note', type: 'text' },
    { key: 'status', label: 'Status', type: ['live', 'seeded', 'cold'], required: true },
    { key: 'whereItStands', label: 'Where it stands', path: 'body.whereItStands', type: 'text' },
    { key: 'whatEachSideOffers', label: 'What each side offers', path: 'body.whatEachSideOffers', type: 'text' },
    { key: 'secret', label: 'Secret', type: 'text' },
  ],
  rule: [
    { key: 'text', label: 'Rule', type: 'text', required: true },
    { key: 'category', label: 'Category', type: ['combat', 'magic', 'exploration', 'table'], required: true },
    { key: 'replaces', label: 'Replaces', type: 'text' },
    { key: 'why', label: 'Why', type: 'text' },
    { key: 'sinceSession', label: 'Since issue', type: 'number' },
    { key: 'pinned', label: 'Pinned', type: 'boolean' },
  ],
};

/** The list each kind sits under in the file, and the key that names a page in it. */
const SECTIONS: { section: string; kind: PageUpdateKind; nameField: 'name' | 'title'; word: string }[] = [
  { section: 'characters', kind: 'party', nameField: 'name', word: 'character' },
  { section: 'npcs', kind: 'npc', nameField: 'name', word: 'NPC' },
  { section: 'places', kind: 'place', nameField: 'name', word: 'place' },
  { section: 'factions', kind: 'faction', nameField: 'name', word: 'faction' },
  { section: 'threads', kind: 'thread', nameField: 'title', word: 'thread' },
  { section: 'houseRules', kind: 'rule', nameField: 'title', word: 'house rule' },
];

const HAS_ALIASES: readonly PageUpdateKind[] = ['npc', 'place', 'faction', 'thread'];
const TOP_LEVEL = new Set(['format', 'version', 'campaign', 'note', 'prep', ...SECTIONS.map(s => s.section)]);
const SCENE_ROLES: readonly PrepSceneRole[] = ['open', 'pressure', 'turn', 'cliffhanger'];
const SCENE_TEXT = ['title', 'where', 'beat', 'constraint', 'pressure', 'wayOut', 'secret'] as const;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const clean = (s: string) => s.replace(/\r\n?/g, '\n').trim();
const oneLine = (s: string) => s.trim().replace(/\s+/g, ' ');

// ── Reading the file ──────────────────────────────────────────────────────

/** Accepts the bare JSON, or JSON pasted from a chat with its ``` fence or a sentence around it. */
export function parseUpdate(input: string): { data: Obj } | { error: string } {
  const start = input.indexOf('{');
  const end = input.lastIndexOf('}');
  if (start === -1 || end < start) return { error: 'This isn’t an update file. Choose the .json file Claude gave you, or paste all of it.' };
  let data: unknown;
  try {
    data = JSON.parse(input.slice(start, end + 1));
  } catch {
    return { error: 'The file is cut off or damaged, so it can’t be read. Copy all of it, or ask Claude for it again.' };
  }
  if (!isObj(data) || data.format !== UPDATE_FORMAT) {
    return { error: `This JSON isn’t an update for this app (it needs "format": "${UPDATE_FORMAT}").` };
  }
  if (data.version !== UPDATE_VERSION) {
    return { error: `This update uses format version ${String(data.version)}, and the app reads version ${UPDATE_VERSION}.` };
  }
  return { data };
}

type Read = { ok: true; value: string | number | boolean | null } | { ok: false; why: string } | null;

/** One field's value: null means "not in the file" (or blank), which leaves the page alone. */
function readField(raw: unknown, f: Field): Read {
  if (raw === undefined) return null;
  if (raw === null) return f.required ? { ok: false, why: 'can’t be cleared' } : { ok: true, value: null };
  if (f.type === 'number') {
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 9_999
      ? { ok: true, value: raw } : { ok: false, why: 'isn’t a whole number' };
  }
  if (f.type === 'boolean') {
    return typeof raw === 'boolean' ? { ok: true, value: raw } : { ok: false, why: 'isn’t true or false' };
  }
  if (typeof raw !== 'string') return { ok: false, why: 'isn’t text' };
  const text = clean(raw);
  if (!text) return null;
  if (text.length > MAX_TEXT) return { ok: false, why: `is over ${MAX_TEXT.toLocaleString('en-US')} characters` };
  if (Array.isArray(f.type)) {
    const hit = f.type.find(o => o.toLowerCase() === text.toLowerCase());
    return hit ? { ok: true, value: hit } : { ok: false, why: `“${text}” isn’t one of ${f.type.join(', ')}` };
  }
  return { ok: true, value: text };
}

function readNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.filter((v): v is string => typeof v === 'string').map(oneLine)
    .filter(n => { const k = nameKey(n); if (!k || seen.has(k)) return false; seen.add(k); return true; });
}

function at(doc: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((v, k) => (isObj(v) ? v[k] : undefined), doc);
}

const show = (v: unknown): string | undefined =>
  v === undefined || v === null || v === '' ? undefined : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);

// ── Planning ──────────────────────────────────────────────────────────────

type Existing = { id: string; name: string; aliases?: string[]; doc: unknown };

function existingOf(kind: PageUpdateKind, ctx: UpdateContext): Existing[] {
  switch (kind) {
    case 'npc': return ctx.npcs.map(d => ({ id: d.id, name: d.name, aliases: d.aliases, doc: d }));
    case 'place': return ctx.locations.map(d => ({ id: d.id, name: d.name, aliases: d.aliases, doc: d }));
    case 'faction': return ctx.factions.map(d => ({ id: d.id, name: d.name, aliases: d.aliases, doc: d }));
    case 'party': return ctx.characters.map(d => ({ id: d.id, name: d.name, doc: d }));
    case 'thread': return ctx.threads.map(d => ({ id: d.id, name: d.title, aliases: d.aliases, doc: d }));
    // Core rules are constants in the code; only house rules are documents.
    case 'rule': return ctx.rules.filter(r => r.kind === 'house').map(d => ({ id: d.id, name: d.title, doc: d }));
  }
}

/** Exact name first, then any alias on either side. Never fuzzy: a wrong match would overwrite the wrong page. */
function findExisting(list: Existing[], name: string, aliases: string[]): Existing[] {
  const byName = list.filter(e => nameKey(e.name ?? '') === nameKey(name));
  if (byName.length) return byName;
  const keys = new Set([name, ...aliases].map(nameKey));
  return list.filter(e => [e.name ?? '', ...(e.aliases ?? [])].some(n => keys.has(nameKey(n))));
}

export function planUpdate(data: Obj, ctx: UpdateContext): UpdatePlan {
  const items: UpdateItem[] = [];
  const unchanged: string[] = [];
  const problems: string[] = [];

  for (const k of Object.keys(data)) if (!TOP_LEVEL.has(k)) problems.push(`The app doesn’t know “${k}”, so that part is ignored.`);

  // ── Campaign ──
  const campaign = isObj(data.campaign) ? data.campaign : {};
  const forName = typeof campaign.name === 'string' ? oneLine(campaign.name) : '';
  const otherCampaign = forName && nameKey(forName) !== nameKey(ctx.campaign.name) ? forName : undefined;
  if (typeof campaign.description === 'string' && clean(campaign.description)) {
    const after = clean(campaign.description);
    if (after.length > MAX_TEXT) problems.push('The campaign description is too long, so it is ignored.');
    else if (after === clean(ctx.campaign.description ?? '')) unchanged.push('Campaign description');
    else {
      items.push({
        key: 'campaign', kind: 'campaign', name: ctx.campaign.name, id: ctx.campaign.id, warnings: [],
        changes: [{ key: 'campaign.description', label: 'Description', path: 'description', before: show(ctx.campaign.description), after, value: after }],
      });
    }
  }

  // Names this file creates, so an NPC can join a faction from the same file and a scene can cast a new NPC.
  const namesIn = (section: string, field: string) => new Set(
    (Array.isArray(data[section]) ? data[section] as unknown[] : [])
      .filter(isObj).flatMap(o => [o[field], ...(Array.isArray(o.aliases) ? o.aliases : [])])
      .filter((n): n is string => typeof n === 'string').map(nameKey),
  );
  const newFactions = namesIn('factions', 'name');

  // ── Pages ──
  for (const { section, kind, nameField, word } of SECTIONS) {
    const list = data[section];
    if (list === undefined) continue;
    if (!Array.isArray(list)) { problems.push(`“${section}” isn’t a list, so it is ignored.`); continue; }

    const existing = existingOf(kind, ctx);
    const claimed = new Set<string>();

    list.forEach((raw, i) => {
      const name = isObj(raw) && typeof raw[nameField] === 'string' ? oneLine(raw[nameField] as string) : '';
      if (!isObj(raw) || !name) { problems.push(`Entry ${i + 1} under “${section}” has no ${nameField}, so it is skipped.`); return; }

      const hasAliases = HAS_ALIASES.includes(kind);
      const aliases = hasAliases ? readNames(raw.aliases).filter(a => nameKey(a) !== nameKey(name)) : [];
      const hits = findExisting(existing, name, aliases);
      if (hits.length > 1) {
        problems.push(`${name} matches more than one ${word} (${hits.map(h => h.name).join(', ')}), so it is skipped.`);
        return;
      }
      const hit = hits[0] ?? null;
      const claim = hit ? hit.id : nameKey(name);
      if (claimed.has(claim)) { problems.push(`${name} is in the file twice. Only the first is used.`); return; }
      claimed.add(claim);

      const key = `${kind}:${hit?.id ?? `new-${i}`}`;
      const warnings: string[] = [];
      const changes: UpdateChange[] = [];

      const known = new Set([nameField, ...(hasAliases ? ['aliases'] : []), ...FIELDS[kind].map(f => f.key)]);
      const unknown = Object.keys(raw).filter(k => !known.has(k));
      if (unknown.length) warnings.push(`Ignored, because the app has no such field: ${unknown.join(', ')}.`);

      for (const f of FIELDS[kind]) {
        const read = readField(raw[f.key], f);
        if (!read) continue;
        if (!read.ok) { warnings.push(`${f.label} ${read.why}, so it is left as it is.`); continue; }
        const { value } = read;
        const path = f.path ?? f.key;

        if (f.type === 'faction' && typeof value === 'string') {
          const found = findExisting(existingOf('faction', ctx), value, []);
          if (found.length > 1 || (found.length === 0 && !newFactions.has(nameKey(value)))) {
            warnings.push(found.length ? `“${value}” matches more than one faction, so it is left out.` : `There is no faction called “${value}”, so it is left out.`);
            continue;
          }
          const npc = hit?.doc as Npc | undefined;
          if (found.length === 1 && npc?.factionId === found[0].id) continue;
          changes.push({ key: `${key}.${f.key}`, label: f.label, path, before: npc?.factionName, after: found[0]?.name ?? value, value: { factionNamed: value } });
          continue;
        }

        const current = f.type === 'faction' ? (hit?.doc as Npc | undefined)?.factionName : at(hit?.doc, path);
        const same = typeof value === 'string'
          ? typeof current === 'string' && clean(current) === value
          : value === null ? show(current) === undefined : current === value;
        if (same || (!hit && value === null)) continue;
        changes.push({ key: `${key}.${f.key}`, label: f.label, path, before: show(current), after: show(value), value });
      }

      // ── Names ──
      const taken = (n: string) => ctx.targets.filter(t =>
        !(t.ref.kind === kind && t.ref.id === hit?.id)
        && [t.name, ...(t.aliases ?? [])].some(x => nameKey(x ?? '') === nameKey(n)));
      const clash = (n: string) => {
        const others = kind === 'rule' ? [] : taken(n);
        return others.length ? sharedNameWarning(n, kind as MentionKind, others) : null;
      };
      let risky = false;
      if (hasAliases) {
        const have = new Set([hit?.name ?? name, ...(hit?.aliases ?? [])].map(nameKey));
        const add = [...(hit ? [name] : []), ...aliases].filter(a => !have.has(nameKey(a)));
        if (add.length) {
          const clashes = add.map(clash).filter((w): w is string => !!w);
          changes.push({
            key: `${key}.aliases`, label: hit ? 'New aliases' : 'Aliases', path: 'aliases', after: add.join(' · '), value: add,
            ...(clashes.length ? { warning: clashes.join(' '), risky: true } : {}),
          });
          if (!hit && clashes.length) risky = true;
        }
      }

      if (hit) {
        // Matched on a shared alias, not the name: it may be a different
        // person who goes by the same thing ("the Captain"). The row is headed
        // with the existing page's name, so say why it matched, and start every
        // change unticked rather than overwrite the wrong page by default.
        if (changes.length && nameKey(hit.name) !== nameKey(name)) {
          const theirs = new Set([hit.name, ...(hit.aliases ?? [])].map(nameKey));
          const shared = [name, ...aliases].find(n => theirs.has(nameKey(n))) ?? name;
          warnings.unshift(`“${name}” in the file was matched to ${hit.name} because both go by “${shared}”. Nothing is ticked: check it’s the same ${word} first.`);
          for (const c of changes) c.risky = true;
        }
        if (changes.length || warnings.length) items.push({ key, kind, name: hit.name, id: hit.id, changes, warnings });
        else unchanged.push(hit.name);
        return;
      }

      const nameClash = clash(name);
      if (nameClash) { warnings.push(nameClash); risky = true; }
      if (kind === 'rule' && !changes.some(c => c.path === 'text')) {
        problems.push(`The house rule “${name}” has no text, so it is skipped.`);
        return;
      }
      if ((kind === 'npc' || kind === 'place' || kind === 'faction') && !changes.some(c => c.path === 'description')) {
        warnings.push('No description. The app asks for one when you next edit it.');
      }
      items.push({ key, kind, name, id: null, changes, warnings, ...(risky ? { risky } : {}) });
    });
  }

  // ── Prep ──
  if (data.prep !== undefined) {
    if (!isObj(data.prep)) problems.push('“prep” isn’t readable, so it is ignored.');
    else planPrep(data.prep, ctx, new Set([...namesIn('npcs', 'name'), ...namesIn('characters', 'name')]), { items, unchanged, problems });
  }

  items.sort((a, b) => UPDATE_KIND_ORDER.indexOf(a.kind) - UPDATE_KIND_ORDER.indexOf(b.kind));
  return {
    ...(typeof data.note === 'string' && data.note.trim() ? { note: clean(data.note).slice(0, 600) } : {}),
    ...(otherCampaign ? { otherCampaign } : {}),
    ...(!forName ? { unnamedCampaign: true } : {}),
    items, unchanged, problems,
  };
}

/**
 * Name → person id for a scene's cast. The preview and the write both build
 * it here, so the cast that was compared is the cast that is saved. Earlier
 * levels win (names before aliases); a name two people share within one level
 * is ambiguous and maps to `null`, because picking one would be a guess.
 */
export function castIndex(levels: { id: string; names: readonly string[] }[][]): Map<string, string | null> {
  const index = new Map<string, string | null>();
  for (const level of levels) {
    const here = new Map<string, Set<string>>();
    for (const p of level) {
      for (const n of p.names) {
        const k = nameKey(n ?? '');
        if (!k || index.has(k)) continue;
        here.set(k, (here.get(k) ?? new Set<string>()).add(p.id));
      }
    }
    for (const [k, ids] of here) index.set(k, ids.size === 1 ? [...ids][0] : null);
  }
  return index;
}

/** The campaign's people as castIndex levels: every name first, then NPC aliases. */
export function existingCast(ctx: Pick<UpdateContext, 'npcs' | 'characters'>) {
  return [
    [...ctx.npcs, ...ctx.characters].map(p => ({ id: p.id, names: [p.name] })),
    ctx.npcs.map(n => ({ id: n.id, names: n.aliases ?? [] })),
  ];
}

/** A scene in full, so the preview shows everything a tick will write. */
function sceneText(s: Omit<PrepScene, 'castIds'> & { cast?: string[] }, i: number): string {
  return [
    `${i + 1}. ${s.title || 'Untitled'}${s.where ? ` (${s.where})` : ''}`,
    s.beat,
    s.constraint && `Constraint: ${s.constraint}`,
    s.pressure && `Pressure: ${s.pressure}`,
    s.wayOut && `Way out: ${s.wayOut}`,
    s.secret && `Secret: ${s.secret}`,
    s.cast?.length && `Cast: ${s.cast.join(', ')}`,
  ].filter(Boolean).join('\n');
}

function planPrep(
  raw: Obj, ctx: UpdateContext, newPeople: ReadonlySet<string>,
  out: Pick<UpdatePlan, 'items' | 'unchanged' | 'problems'>,
) {
  const current = ctx.prep?.prep ?? null;
  const changes: UpdateChange[] = [];
  const warnings: string[] = [];

  const unknown = Object.keys(raw).filter(k => !['sessionTitle', 'scenes', 'reminders'].includes(k));
  if (unknown.length) warnings.push(`Ignored, because the app has no such field: ${unknown.join(', ')}.`);

  if (typeof raw.sessionTitle === 'string' && clean(raw.sessionTitle)) {
    const after = oneLine(raw.sessionTitle).slice(0, 200);
    if (after !== current?.sessionTitle) {
      changes.push({ key: 'prep.sessionTitle', label: 'Title', path: 'sessionTitle', before: show(current?.sessionTitle), after, value: after });
    }
  }

  if (raw.scenes !== undefined) {
    const list = Array.isArray(raw.scenes) ? raw.scenes.filter(isObj) : [];
    if (!list.length || !Array.isArray(raw.scenes) || list.length !== raw.scenes.length || list.length > 30) {
      warnings.push('The scenes aren’t readable, so the script is left as it is.');
    } else {
      const index = castIndex(existingCast(ctx));
      const missing = new Set<string>();
      const ambiguous = new Set<string>();

      const scenes: SceneDraft[] = list.map((s, i) => {
        const text = Object.fromEntries(SCENE_TEXT.map(k => [k, typeof s[k] === 'string' ? clean(s[k] as string).slice(0, 4_000) : '']));
        // An ambiguous name is dropped here, so the write never has to guess.
        const cast = readNames(s.cast).filter(n => {
          if (index.get(nameKey(n)) !== null) return true;
          ambiguous.add(n);
          return false;
        });
        for (const n of cast) if (!index.get(nameKey(n)) && !newPeople.has(nameKey(n))) missing.add(n);
        const role = SCENE_ROLES.find(r => r === s.role) ?? (i === 0 ? 'open' : i === list.length - 1 ? 'cliffhanger' : 'pressure');
        // Art belongs to the scene, not the draft: keep it when the title survives.
        const imageUrl = current?.scenes?.find(c => nameKey(c.title) === nameKey(text.title))?.imageUrl;
        return {
          role, title: text.title, where: text.where, beat: text.beat, cast,
          ...(text.constraint ? { constraint: text.constraint } : {}),
          ...(text.pressure ? { pressure: text.pressure } : {}),
          ...(text.wayOut ? { wayOut: text.wayOut } : {}),
          ...(text.secret ? { secret: text.secret } : {}),
          ...(imageUrl ? { imageUrl } : {}),
        };
      });
      if (missing.size) warnings.push(`Not in the campaign or this file, so left out of the cast: ${[...missing].join(', ')}.`);
      if (ambiguous.size) warnings.push(`More than one person goes by ${[...ambiguous].map(n => `“${n}”`).join(', ')}, so left out of the cast. Use their full names.`);

      // Someone this file creates has no id yet; compare them by name so
      // adding them to a scene still counts as a change.
      const castOf = (s: SceneDraft) => [...new Set(s.cast.map(n => {
        const k = nameKey(n);
        return index.get(k) ?? (newPeople.has(k) ? `new:${k}` : '');
      }).filter(Boolean))];
      const same = JSON.stringify(scenes.map(s => comparable(s, castOf(s))))
        === JSON.stringify((current?.scenes ?? []).map(s => comparable(s, s.castIds)));
      if (!same) {
        const old = current?.scenes ?? [];
        const replacing = old.length > 0;
        const nameById = new Map([...ctx.npcs, ...ctx.characters].map(p => [p.id, p.name]));
        // Art is carried over by title (above), so a renamed scene loses its art.
        const lostArt = old.filter(o => o.imageUrl && !scenes.some(s => nameKey(s.title) === nameKey(o.title)));
        const notes = [
          replacing && 'Replaces the whole script, including any scenes you edited in Prep.',
          lostArt.length > 0 && `Art is kept only where a scene keeps its title, so ${lostArt.map(o => `“${o.title || 'Untitled'}”`).join(', ')} ${lostArt.length === 1 ? 'loses its' : 'lose their'} art.`,
          // The write clears it: it was drafted for the old first scene.
          current?.alternateOpening?.trim() && 'Also drops the alternate opening, which was written for the old first scene.',
        ].filter((n): n is string => !!n);
        changes.push({
          key: 'prep.scenes', label: 'Script', path: 'scenes',
          before: replacing
            ? old.map((o, i) => sceneText({ ...o, cast: o.castIds.map(id => nameById.get(id)).filter((n): n is string => !!n) }, i)).join('\n\n')
            : undefined,
          after: scenes.map(sceneText).join('\n\n'),
          value: scenes,
          ...(notes.length ? { warning: notes.join(' '), risky: true } : {}),
        });
      }
    }
  }

  if (raw.reminders !== undefined) {
    const list = readNames(raw.reminders).slice(0, 40);
    const before = current?.prepReminders ?? [];
    if (list.length && JSON.stringify(list) !== JSON.stringify(before)) {
      changes.push({
        key: 'prep.reminders', label: 'Before the table', path: 'prepReminders',
        before: before.length ? before.join('\n') : undefined, after: list.join('\n'), value: list,
        ...(before.length ? { warning: 'Replaces the checklist and clears its ticks.', risky: true } : {}),
      });
    }
  }

  if (changes.length || warnings.length) out.items.push({ key: 'prep', kind: 'prep', name: 'Prep', id: 'current', changes, warnings });
  else out.unchanged.push('Prep');
}

function comparable(s: Omit<PrepScene, 'castIds'>, cast: string[]) {
  return [s.role, ...SCENE_TEXT.map(k => clean(s[k] ?? '')), [...cast].sort()];
}

// ── Ticks ─────────────────────────────────────────────────────────────────

/** A new page is one tick (its item key); an existing page is one tick per change. */
export function tickKeys(item: UpdateItem): string[] {
  return item.id === null ? [item.key] : item.changes.map(c => c.key);
}

/**
 * Everything except changes with a consequence to read first. Nothing at all
 * for another campaign's file, or for one that doesn't say which it's for.
 */
export function defaultTicks(plan: UpdatePlan): Set<string> {
  if (plan.otherCampaign || plan.unnamedCampaign) return new Set();
  return new Set(plan.items.flatMap(it => (
    it.id === null ? (it.risky ? [] : [it.key]) : it.changes.filter(c => !c.risky).map(c => c.key)
  )));
}

export function countTicked(plan: UpdatePlan, ticked: ReadonlySet<string>) {
  let creates = 0, updates = 0;
  for (const it of plan.items) {
    if (!tickKeys(it).some(k => ticked.has(k))) continue;
    if (it.id === null) creates++; else updates++;
  }
  return { creates, updates };
}
