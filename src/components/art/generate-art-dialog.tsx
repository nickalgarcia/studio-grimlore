'use client';

import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { getArtBriefDraft } from '@/app/actions';
import { useCampaign } from '@/components/campaign/campaign-provider';
import { MonoLabel } from '@/components/shared/section-header';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { idTokenFor, useUser } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { ART_ASPECT_CLASS, ART_LABEL, MAX_CAST, MAX_PLACES, MAX_STYLE_REFS, isOwnStorageUrl, type ArtKind } from '@/lib/art';
import { GLYPH } from '@/lib/pages';
import { cn } from '@/lib/utils';

type Place = { id: string; name: string; description: string; imageUrl?: string };
/** One picture in the dialog. No blob means the slot's saved art, which only the server can read. */
type Version = { id: number; url: string; blob?: Blob; note: string };

const SAVED = 0;

/**
 * A drawn picture as JPEG base64, for sending back to be changed. Gemini's PNGs
 * can be several MB and the request has to fit in 4.5 MB.
 */
async function toJpegBase64(blob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot process images.');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
}

type CastOption = { id: string; name: string; look?: string; portraitUrl?: string; party: boolean };

const field = 'w-full bg-panel border-[1.5px] border-line2 px-3 py-2 outline-none focus:border-ink';
const quiet = 'h-10 px-4 border-[1.5px] border-line2 font-mono font-bold text-[12px] tracking-[0.14em] hover:border-ink disabled:opacity-50';
const copilot = 'h-10 px-4 inline-flex items-center gap-2 border-[1.5px] border-holo text-holo font-mono font-bold text-[12px] tracking-[0.14em] disabled:opacity-50';

/**
 * Brief → Gemini → preview → USE THIS, for any image slot. Every picture drawn
 * stays in the dialog until it closes, to compare or to change one thing about.
 * The image only
 * becomes the slot's art through `onUse`, which is the slot's ordinary upload
 * handler: a generated image is re-encoded and stored exactly like a dropped
 * file, so nothing downstream knows the difference.
 */
export function GenerateArtDialog({
  open, onOpenChange, kind, title, initialBrief, context, caption, places, suggestedCast, defaultCast, currentUrl, onUse,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: ArtKind;
  /** What this image is for, e.g. "Issue #9: The Warden's Door". */
  title: string;
  initialBrief?: string;
  /** What the co-pilot drafts the brief from: a recap, a scene beat, a page. Absent hides the button. */
  context?: string;
  /** A panel's caption: the drafted brief shows exactly that moment. */
  caption?: string;
  /** Scene art: the places the scene is set in, so the brief matches their pages and the art their pictures. */
  places?: Place[];
  /** Character and NPC ids listed first and marked IN THIS, e.g. the issue's mentions. */
  suggestedCast?: string[];
  /** Ids selected when the dialog opens. */
  defaultCast?: string[];
  /** The slot's saved art, offered as a version to change. */
  currentUrl?: string;
  onUse: (file: File) => Promise<void>;
}) {
  const { activeCampaign, codex } = useCampaign();
  const { user } = useUser();
  const { toast } = useToast();

  const [brief, setBrief] = React.useState('');
  const [selected, setSelected] = React.useState<string[]>([]);
  const [drafting, setDrafting] = React.useState(false);
  const [generating, setGenerating] = React.useState(false);
  const [using, setUsing] = React.useState(false);
  const [versions, setVersions] = React.useState<Version[]>([]);
  const [shownId, setShownId] = React.useState<number | null>(null);
  const [change, setChange] = React.useState('');
  /** Places whose picture the DM turned off, e.g. a town drawn before the disaster. */
  const [placesOff, setPlacesOff] = React.useState<string[]>([]);
  const nextId = React.useRef(SAVED + 1);
  const shown = versions.find(v => v.id === shownId) ?? null;
  const drawn = versions.some(v => v.blob);
  // Only pictures the art route will fetch: one it refuses fails the whole request.
  const readable = (url: string) => !!user && isOwnStorageUrl(url, user.uid);
  const pictured = (places ?? []).slice(0, MAX_PLACES)
    .filter((p): p is Place & { imageUrl: string } => !!p.imageUrl && readable(p.imageUrl));
  // A drawn picture goes back as bytes; saved art only if the route can read it.
  const changeable = !!shown && (!!shown.blob || readable(shown.url));

  // Everyone who can appear in art: the party, then NPCs worth offering
  // (in this issue or page, or with a portrait or Look to send).
  const suggested = React.useMemo(() => new Set(suggestedCast ?? []), [suggestedCast]);
  const options: CastOption[] = React.useMemo(() => {
    const party = (codex.raw.characters ?? []).map(c => ({ id: c.id, name: c.name, look: c.look, portraitUrl: c.portraitUrl, party: true }));
    const npcs = (codex.raw.npcs ?? [])
      .filter(n => suggested.has(n.id) || (defaultCast ?? []).includes(n.id) || n.portraitUrl || n.look)
      .map(n => ({ id: n.id, name: n.name, look: n.look, portraitUrl: n.portraitUrl, party: false }));
    const rank = (o: CastOption) => (suggested.has(o.id) ? 0 : 1);
    return [...party, ...npcs.sort((a, b) => a.name.localeCompare(b.name))]
      .sort((a, b) => rank(a) - rank(b));
  }, [codex.raw.characters, codex.raw.npcs, suggested, defaultCast]);

  // Fresh form each time the dialog opens, and only then. Callers pass
  // `defaultCast` inline, so depending on it would wipe the brief mid-edit
  // on every parent render (the codex streams).
  const wasOpen = React.useRef(false);
  // Object URLs hold their blob in memory until revoked.
  const objectUrls = React.useRef<string[]>([]);
  const releaseUrls = React.useCallback(() => {
    objectUrls.current.forEach(u => URL.revokeObjectURL(u));
    objectUrls.current = [];
  }, []);
  React.useEffect(() => {
    if (open && !wasOpen.current) {
      setBrief(initialBrief?.trim() ?? '');
      setSelected((defaultCast ?? []).filter(id => options.some(o => o.id === id)).slice(0, MAX_CAST));
      setVersions(currentUrl ? [{ id: SAVED, url: currentUrl, note: 'The saved picture' }] : []);
      setShownId(currentUrl ? SAVED : null);
      setChange('');
      setPlacesOff([]);
    }
    if (!open && wasOpen.current) {
      setVersions([]);
      releaseUrls();
    }
    wasOpen.current = open;
  });
  React.useEffect(() => releaseUrls, [releaseUrls]);

  const toggle = (id: string) => setSelected(prev => (
    prev.includes(id) ? prev.filter(x => x !== id) : prev.length < MAX_CAST ? [...prev, id] : prev
  ));

  const draft = async () => {
    if (!activeCampaign || !context?.trim()) return;
    setDrafting(true);
    const { data, error } = await getArtBriefDraft(await idTokenFor(user), {
      kind,
      campaignName: activeCampaign.name,
      title: title.slice(0, 200),
      ...(caption?.trim() ? { caption: caption.trim().slice(0, 400) } : {}),
      context: context.slice(0, 16_000),
      castNames: options.slice(0, 60).map(o => o.name.slice(0, 120)),
      // Only a scene's suggested cast means "is there"; an issue's is everyone it mentions.
      ...(kind === 'scene' ? { present: options.filter(o => suggested.has(o.id)).slice(0, 60).map(o => o.name.slice(0, 120)) } : {}),
      ...(places?.length ? {
        places: places.slice(0, MAX_PLACES).filter(p => p.description)
          .map(p => ({ name: p.name.slice(0, 200), description: p.description.slice(0, 1_500) })),
      } : {}),
    });
    setDrafting(false);
    if (!data) {
      toast({ variant: 'destructive', title: 'No brief', description: error ?? 'Try again.' });
      return;
    }
    setBrief(data.brief);
    const byName = new Map(options.map(o => [o.name.trim().toLowerCase(), o.id]));
    setSelected(data.cast.map(n => byName.get(n.trim().toLowerCase())).filter((id): id is string => !!id).slice(0, MAX_CAST));
  };

  /** Draws from the brief, or with `edit` changes one thing about the picture showing. */
  const generate = async (edit?: { change: string; from: Version }) => {
    if (!activeCampaign || busy || (!edit && !brief.trim())) return;
    setGenerating(true);
    try {
      const editing = edit && {
        change: edit.change,
        source: edit.from.blob ? { jpeg: await toJpegBase64(edit.from.blob) } : { url: edit.from.url },
      };
      const cast = selected
        .map(id => options.find(o => o.id === id))
        .filter((o): o is CastOption => !!o)
        .map(o => ({ name: o.name, look: o.look?.slice(0, 800), portraitUrl: o.portraitUrl }));
      const res = await fetch('/api/generate-art', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await idTokenFor(user)}` },
        body: JSON.stringify({
          kind,
          campaignName: activeCampaign.name,
          brief: brief.trim(),
          style: activeCampaign.artStyle,
          styleRefUrls: (activeCampaign.styleRefUrls ?? []).slice(0, MAX_STYLE_REFS),
          cast,
          ...(editing
            ? { edit: editing }
            : { places: pictured.filter(p => !placesOff.includes(p.id)).map(p => ({ name: p.name.slice(0, 200), imageUrl: p.imageUrl })) }),
        }),
      });
      if (!res.ok) {
        // The route's error bodies are written for the DM.
        const message = (await res.text()).slice(0, 300) || 'Try again.';
        toast({ variant: 'destructive', title: 'No image', description: message });
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      objectUrls.current.push(url);
      const id = nextId.current++;
      setVersions(prev => [...prev, { id, url, blob, note: edit ? edit.change : 'Drawn from the brief' }]);
      setShownId(id);
      if (edit) setChange('');
    } catch {
      toast({ variant: 'destructive', title: 'No image', description: 'The request failed. Check your connection.' });
    } finally {
      setGenerating(false);
    }
  };

  const use = async () => {
    if (!shown?.blob) return;
    setUsing(true);
    try {
      const ext = shown.blob.type.split('/')[1] ?? 'png';
      await onUse(new File([shown.blob], `generated.${ext}`, { type: shown.blob.type || 'image/png' }));
      onOpenChange(false);
    } catch (e) {
      toast({ variant: 'destructive', title: 'Image not saved', description: (e as Error).message });
    } finally {
      setUsing(false);
    }
  };

  const wide = kind === 'scene';
  const styled = !!(activeCampaign?.artStyle?.trim() || activeCampaign?.styleRefUrls?.length);
  const busy = drafting || generating || using;

  const versionName = (v: Version) => (v.id === SAVED ? 'SAVED' : `V${versions.filter(o => o.id !== SAVED).indexOf(v) + 1}`);
  const applyChange = () => { if (shown && changeable && change.trim()) void generate({ change: change.trim(), from: shown }); };

  const preview = (
    <div className="flex flex-col gap-2 min-w-0">
      <div className={cn('relative w-full bg-panel border-[3px] border-ink', ART_ASPECT_CLASS[kind])}>
        {shown && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shown.url} alt={`${versionName(shown)}: ${shown.note}`} className="absolute inset-0 w-full h-full object-cover" />
        )}
        {(generating || !shown) && (
          <span
            aria-live="polite"
            className={cn(
              'absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center font-mono font-bold text-[11px] tracking-[0.16em]',
              shown ? 'bg-scrim text-ink' : 'text-mute',
            )}
          >
            {generating ? <><Loader2 className="h-5 w-5 animate-spin text-holo" />DRAWING… 15–40 S</> : 'PREVIEW'}
          </span>
        )}
      </div>

      {versions.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Versions">
          {versions.map(v => (
            <button
              key={v.id}
              type="button"
              aria-pressed={v.id === shownId}
              onClick={() => setShownId(v.id)}
              disabled={busy}
              title={v.note}
              className="flex-none flex flex-col items-center gap-1 disabled:opacity-50"
            >
              <span className={cn('relative block h-14 bg-panel border-[1.5px]', ART_ASPECT_CLASS[kind], v.id === shownId ? 'border-spot' : 'border-line2')}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={v.url} alt="" className="absolute inset-0 w-full h-full object-cover" />
              </span>
              <span className={cn('font-mono font-bold text-[11px] tracking-[0.12em]', v.id === shownId ? 'text-spot' : 'text-mute')}>{versionName(v)}</span>
            </button>
          ))}
        </div>
      )}

      {shown && !changeable && (
        <p className="text-[13px] text-mute">
          This picture was saved somewhere the art generator can’t read, so it can’t be changed. Generate a new one, or upload it again first.
        </p>
      )}
      {changeable && shown && (
        <div className="flex flex-col gap-1.5">
          <label className="flex flex-col gap-1.5">
            <MonoLabel className="text-mute">Change just this · {versionName(shown)}</MonoLabel>
            <input
              value={change}
              onChange={e => setChange(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); applyChange(); } }}
              maxLength={500}
              placeholder="Same picture, but darker."
              className={cn(field, 'text-[16px]')}
            />
          </label>
          <button type="button" onClick={applyChange} disabled={busy || !change.trim()} className={cn(copilot, 'h-8 px-2.5 text-[11px] self-start')}>
            {GLYPH.copilot} CHANGE IT
          </button>
        </div>
      )}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={o => { if (!busy) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-3xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <MonoLabel className="text-holo">{GLYPH.copilot} Generate {ART_LABEL[kind].toLowerCase()}</MonoLabel>
          <DialogTitle className="font-headline font-black text-[30px] leading-[0.95] uppercase">{title}</DialogTitle>
          <DialogDescription>
            Gemini draws it from your brief, the campaign&apos;s art direction and the portraits of the characters you pick.
          </DialogDescription>
        </DialogHeader>

        <div className={cn('gap-5', wide ? 'flex flex-col' : 'grid md:grid-cols-[minmax(0,1fr)_260px]')}>
          {wide && preview}

          <div className="flex flex-col gap-4 min-w-0">
            <label className="flex flex-col gap-1.5">
              <span className="flex items-center justify-between gap-2">
                <MonoLabel className="text-mute">Brief</MonoLabel>
                {context?.trim() && (
                  <button type="button" onClick={draft} disabled={busy} className={cn(copilot, 'h-8 px-2.5 text-[11px]')}>
                    {drafting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {GLYPH.copilot} DRAFT WITH CO-PILOT
                  </button>
                )}
              </span>
              <textarea
                value={brief}
                onChange={e => setBrief(e.target.value)}
                rows={5}
                maxLength={2_000}
                placeholder="Who is where, doing what. The camera (wide, close, low angle), the light, the mood."
                className={cn(field, 'text-[17px] leading-[1.5] resize-y')}
              />
            </label>

            <div className="flex flex-col gap-1.5">
              <MonoLabel className="text-mute">In the image · {selected.length} of {MAX_CAST}</MonoLabel>
              {options.length === 0 ? (
                <p className="italic text-[15px] text-mute">No characters in this campaign yet.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5 max-h-[148px] overflow-y-auto">
                  {options.map(o => {
                    const on = selected.includes(o.id);
                    return (
                      <button
                        key={o.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggle(o.id)}
                        disabled={!on && selected.length >= MAX_CAST}
                        title={o.portraitUrl ? undefined : 'No portrait: only the name and Look are sent'}
                        className={cn(
                          'inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 border-[1.5px] text-[15px] disabled:opacity-40',
                          on ? 'bg-ink text-bg border-ink' : 'border-line2 hover:border-ink',
                        )}
                      >
                        {o.portraitUrl
                          // eslint-disable-next-line @next/next/no-img-element
                          ? <img src={o.portraitUrl} alt="" className="w-5 h-5 rounded-full object-cover" />
                          : <span aria-hidden="true" className="w-5 text-center font-mono text-[11px]">{GLYPH.person}</span>}
                        {o.name}
                        {suggested.has(o.id) && <span className={cn('font-mono font-bold text-[11px] tracking-[0.12em]', on ? 'text-bg' : 'text-spot')}>IN THIS</span>}
                        {!o.portraitUrl && <span className="font-mono text-[11px] tracking-[0.12em] opacity-70">NO ART</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {pictured.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <MonoLabel className="text-mute">Match the look of</MonoLabel>
                <div className="flex flex-wrap gap-1.5">
                  {pictured.map(p => {
                    const on = !placesOff.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setPlacesOff(prev => (on ? [...prev, p.id] : prev.filter(x => x !== p.id)))}
                        title="Turn off if the scene is somewhere this picture doesn't show, or the place has changed"
                        className={cn(
                          'inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 border-[1.5px] text-[15px]',
                          on ? 'bg-ink text-bg border-ink' : 'border-line2 hover:border-ink',
                        )}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.imageUrl} alt="" className="w-5 h-5 object-cover" />
                        {p.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <p className="font-mono text-[11px] tracking-[0.1em] text-mute">
              {styled
                ? `USING YOUR ART DIRECTION${activeCampaign?.styleRefUrls?.length ? ` + ${activeCampaign.styleRefUrls.length} STYLE REF` : ''}.`
                : 'NO ART DIRECTION SET: USING THE DEFAULT STYLE. SET IT IN THE CAMPAIGN MENU → ART DIRECTION.'}
            </p>
          </div>

          {!wide && preview}
        </div>

        <div className="flex flex-wrap gap-2 justify-end">
          <button type="button" onClick={() => onOpenChange(false)} disabled={busy} className={quiet}>CANCEL</button>
          <button type="button" onClick={() => void generate()} disabled={busy || !brief.trim()} className={copilot}>
            {generating && <Loader2 className="h-4 w-4 animate-spin" />}
            {GLYPH.copilot} {drawn ? 'TRY AGAIN' : 'GENERATE'}
          </button>
          {shown?.blob && (
            <button
              type="button"
              onClick={use}
              disabled={busy}
              className="h-10 px-4 inline-flex items-center gap-2 bg-spot text-spot-on font-headline font-black text-[17px] uppercase disabled:opacity-50"
            >
              {using && <Loader2 className="h-4 w-4 animate-spin" />}
              Use {versionName(shown)}
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
