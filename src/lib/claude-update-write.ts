import {
  arrayUnion, collection, deleteField, doc, serverTimestamp, writeBatch, type Firestore,
} from 'firebase/firestore';
import { clientCreatedAt } from '@/firebase/firestore/campaign-collection';
import { nextThreadTag } from '@/firebase/firestore/use-threads';
import {
  castIndex, existingCast,
  type UpdateContext, type UpdateKind, type UpdatePlan, type NameRef, type SceneDraft, type UpdateChange,
} from '@/lib/claude-update';
import { nameKey } from '@/lib/roster-import';
import type { PrepScene, SessionPrepState, Thread } from '@/lib/types';

/**
 * Firestore side of "Update from Claude". Runs in the browser as the signed-in
 * owner, like the roster import, under the existing rules.
 */

const COLLECTION: Partial<Record<UpdateKind, string>> = {
  npc: 'npcs', place: 'locations', faction: 'factions', party: 'characters', thread: 'threads',
};

const EMPTY_PREP: NonNullable<SessionPrepState['prep']> = {
  sessionTitle: '', openingScene: '', alternateOpening: '', complications: [],
  npcMotivations: [], characterSpotlights: [], prepReminders: [], openThreadsToPull: [],
};

export type UpdateResult = {
  created: number;
  updated: number;
  /** Factions and cast members left out because the page they need wasn't ticked. */
  leftOut: string[];
};

/**
 * Applies the ticked changes in one batch: all of them land, or none do.
 * Document ids are chosen up front so pages created together can refer to
 * each other (an NPC to its new faction, a scene to its new cast).
 */
export async function applyUpdate(
  firestore: Firestore, uid: string, campaignId: string,
  plan: UpdatePlan, ticked: ReadonlySet<string>, ctx: UpdateContext,
): Promise<UpdateResult> {
  const campaign = doc(firestore, 'users', uid, 'campaigns', campaignId);
  const collectionFor = (kind: UpdateKind) => (kind === 'rule'
    ? collection(firestore, 'users', uid, 'rules')
    : collection(campaign, COLLECTION[kind]!));

  const picked = plan.items
    .map(item => ({ item, changes: item.id === null ? (ticked.has(item.key) ? item.changes : []) : item.changes.filter(c => ticked.has(c.key)) }))
    .filter(({ item, changes }) => (item.id === null ? ticked.has(item.key) : changes.length > 0))
    .map(p => ({ ...p, ref: p.item.kind === 'campaign' ? campaign
      : p.item.kind === 'prep' ? doc(campaign, 'sessionPrep', 'current')
      : p.item.id === null ? doc(collectionFor(p.item.kind)) : doc(collectionFor(p.item.kind), p.item.id) }));

  // ── Names → ids. Existing pages first, then the ones this batch creates. ──
  const factions = new Map<string, { id: string; name: string }>();
  const claim = <T,>(map: Map<string, T>, names: string[], value: T) => {
    for (const n of names) if (n && !map.has(nameKey(n))) map.set(nameKey(n), value);
  };
  for (const f of ctx.factions) claim(factions, [f.name], { id: f.id, name: f.name });
  for (const f of ctx.factions) claim(factions, f.aliases ?? [], { id: f.id, name: f.name });
  const newNames = ({ item, changes }: (typeof picked)[number]) =>
    [item.name, ...((changes.find(c => c.path === 'aliases')?.value as string[] | undefined) ?? [])];
  for (const p of picked) {
    if (p.item.id === null && p.item.kind === 'faction') claim(factions, newNames(p), { id: p.ref.id, name: p.item.name });
  }
  // The same lookup the preview compared with, plus the people this batch creates.
  const people = castIndex([
    ...existingCast(ctx),
    picked.filter(p => p.item.id === null && (p.item.kind === 'npc' || p.item.kind === 'party'))
      .map(p => ({ id: p.ref.id, names: newNames(p) })),
  ]);

  const leftOut = new Set<string>();
  const batch = writeBatch(firestore);
  let created = 0, updated = 0;
  let tags: { tag: string }[] = [...ctx.threads];

  /** One change as Firestore fields. A faction is two: its id, and the name shown without a fetch. */
  const fieldsOf = (c: UpdateChange, creating: boolean): Record<string, unknown> => {
    if (c.path === 'factionId') {
      if (c.value === null) return { factionId: deleteField(), factionName: deleteField() };
      const wanted = (c.value as NameRef).factionNamed;
      const found = factions.get(nameKey(wanted));
      if (!found) { leftOut.add(wanted); return {}; }
      return { factionId: found.id, factionName: found.name };
    }
    if (c.value === null) return { [c.path]: deleteField() };
    // Creating writes the list; updating only ever adds to it.
    if (c.path === 'aliases') return { aliases: creating ? c.value : arrayUnion(...(c.value as string[])) };
    return { [c.path]: c.value };
  };

  for (const { item, changes, ref } of picked) {
    if (item.kind === 'prep') {
      const patch: Partial<NonNullable<SessionPrepState['prep']>> = {};
      for (const c of changes) {
        if (c.path === 'sessionTitle') patch.sessionTitle = c.value as string;
        // Ticks are positions in the list, so a new list starts unticked.
        if (c.path === 'prepReminders') { patch.prepReminders = c.value as string[]; patch.done = []; }
        if (c.path === 'scenes') {
          // Drafted for the old first scene; the preview says it goes.
          patch.alternateOpening = '';
          patch.scenes = (c.value as SceneDraft[]).map(({ cast, ...scene }): PrepScene => ({
            ...scene,
            castIds: [...new Set(cast.map(n => {
              const id = people.get(nameKey(n));
              if (!id) leftOut.add(n);
              return id;
            }).filter((id): id is string => !!id))],
          }));
        }
      }
      // A merge onto a missing prep would leave a partial one that Prep can't render.
      const prep = ctx.prep?.prep ? patch : { ...EMPTY_PREP, ...patch };
      batch.set(ref, { campaignId, prep, updatedAt: serverTimestamp() }, { merge: true });
      updated++;
      continue;
    }

    const fields = Object.assign({}, ...changes.map(c => fieldsOf(c, item.id === null))) as Record<string, unknown>;

    if (item.id !== null) {
      // A faction that couldn't be resolved may leave nothing to write.
      if (Object.keys(fields).length === 0) continue;
      batch.update(ref, {
        ...fields,
        // The rules check campaignId on update, and older documents may lack it.
        ...(COLLECTION[item.kind] ? { campaignId } : {}),
        ...(item.kind === 'thread' || item.kind === 'rule' ? { updatedAt: serverTimestamp() } : {}),
      });
      updated++;
      continue;
    }

    // New documents take the same defaults the app's own editors write.
    switch (item.kind) {
      case 'npc':
        batch.set(ref, { description: '', status: 'Active', importance: 'Minor', ...fields, name: item.name, campaignId });
        break;
      case 'place':
        batch.set(ref, { description: '', ...fields, name: item.name, campaignId });
        break;
      case 'faction':
        batch.set(ref, { description: '', disposition: 'Neutral', ...fields, name: item.name, campaignId, createdAt: serverTimestamp() });
        break;
      case 'party':
        batch.set(ref, {
          backstory: '',
          // The party dock draws no HP bar without both halves; a new character starts unhurt.
          ...(fields.maxHp !== undefined ? { currentHp: fields.maxHp } : {}),
          ...fields, name: item.name, campaignId,
        });
        break;
      case 'thread': {
        const { 'body.whereItStands': whereItStands, 'body.whatEachSideOffers': whatEachSideOffers, ...rest } = fields;
        const body = { ...(whereItStands ? { whereItStands } : {}), ...(whatEachSideOffers ? { whatEachSideOffers } : {}) };
        const tag = nextThreadTag(tags as Thread[]);
        tags = [...tags, { tag }];
        batch.set(ref, {
          status: 'seeded', ...rest, ...(Object.keys(body).length ? { body } : {}),
          title: item.name, tag, campaignId, createdAt: clientCreatedAt(), updatedAt: serverTimestamp(),
        });
        break;
      }
      case 'rule':
        batch.set(ref, {
          category: 'table', pinned: false, ...fields, title: item.name, kind: 'house',
          createdAt: clientCreatedAt(), updatedAt: serverTimestamp(),
        });
        break;
    }
    created++;
  }

  await batch.commit();
  return { created, updated, leftOut: [...leftOut] };
}
