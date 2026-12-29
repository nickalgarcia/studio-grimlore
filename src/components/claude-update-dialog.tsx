'use client';

import * as React from 'react';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useCampaign } from '@/components/campaign/campaign-provider';
import { useFirestore, useUser } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import {
  MAX_ITEMS, UPDATE_KIND_LABEL, UPDATE_KIND_ORDER, countTicked, defaultTicks, parseUpdate, planUpdate, tickKeys,
  type UpdateChange, type UpdateContext, type UpdateItem, type UpdatePlan,
} from '@/lib/claude-update';
import { applyUpdate } from '@/lib/claude-update-write';
import { mentionTargets } from '@/lib/mentions';
import { cn } from '@/lib/utils';
import { AlertTriangle, Loader2, Upload } from 'lucide-react';

type Step = 'input' | 'review' | 'saving';

const MAX_BYTES = 1_000_000;
const LABEL = 'font-mono font-bold text-[11px] tracking-[0.16em] uppercase text-mute';
const CHECKBOX = 'mt-1 h-4 w-4 flex-none accent-[hsl(var(--spot))]';

/**
 * "Update from Claude": bring what a planning chat decided into the campaign.
 *
 * Load the file, see every new page and every changed field as before → after,
 * tick what to accept. See `lib/claude-update.ts` for what it will and won't do.
 */
export function ClaudeUpdateDialog({
  open, onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { activeCampaign, codex, threads, rules, rulesLoading, prep, prepLoading } = useCampaign();
  const firestore = useFirestore();
  const { user } = useUser();
  const { toast } = useToast();

  const [step, setStep] = React.useState<Step>('input');
  const [text, setText] = React.useState('');
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // The campaign as it was compared, kept with the plan so both are applied together.
  const [review, setReview] = React.useState<{ plan: UpdatePlan; ctx: UpdateContext } | null>(null);
  const [ticked, setTicked] = React.useState<Set<string>>(new Set());
  const [dragOver, setDragOver] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const { npcs, locations, factions, characters } = codex.raw;
  // Compared with a half-loaded campaign, existing pages would look new.
  const loading = !npcs || !locations || !factions || !characters || !threads || rulesLoading || prepLoading;

  const reset = () => {
    setStep('input');
    setText('');
    setFileName(null);
    setError(null);
    setReview(null);
    setTicked(new Set());
    setDragOver(false);
  };

  const handleOpenChange = (o: boolean) => {
    // Closing mid-save is allowed, as in the roster import: offline, the commit
    // waits for the connection, and `save` still reports the result.
    if (!o && step !== 'saving') reset();
    onOpenChange(o);
  };

  const readFile = (file: File) => {
    if (!/\.(json|txt|md)$/i.test(file.name)) {
      setError('Choose the .json file Claude gave you, or paste its contents instead.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setError('That file is over 1 MB, which is far more than an update. Check it is the right file.');
      return;
    }
    const reader = new FileReader();
    reader.onload = e => {
      setText(String(e.target?.result ?? ''));
      setFileName(file.name);
      setError(null);
    };
    reader.onerror = () => setError('That file couldn’t be read. Try again, or paste its contents.');
    reader.readAsText(file);
  };

  const preview = () => {
    if (!activeCampaign || loading) return;
    const parsed = parseUpdate(text);
    if ('error' in parsed) { setError(parsed.error); return; }
    const ctx: UpdateContext = {
      campaign: activeCampaign, npcs, locations, factions, characters, threads, rules, prep,
      targets: mentionTargets({ npcs, characters, locations, factions, threads }),
    };
    const plan = planUpdate(parsed.data, ctx);
    if (plan.items.length > MAX_ITEMS) {
      setError(`That update touches ${plan.items.length} pages, and the limit is ${MAX_ITEMS}. Ask Claude to split it.`);
      return;
    }
    setError(null);
    setReview({ plan, ctx });
    setTicked(defaultTicks(plan));
    setStep('review');
  };

  const toggle = (key: string) => setTicked(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const plan = review?.plan ?? null;
  const counts = plan ? countTicked(plan, ticked) : { creates: 0, updates: 0 };
  const total = counts.creates + counts.updates;

  const save = async () => {
    if (!review || !user || !activeCampaign || total === 0) return;
    setStep('saving');
    try {
      const { created, updated, leftOut } = await applyUpdate(firestore, user.uid, activeCampaign.id, review.plan, ticked, review.ctx);
      toast({
        title: `Update applied: ${created} new, ${updated} changed`,
        description: leftOut.length ? `Left out, because you didn’t add them: ${leftOut.join(', ')}.` : undefined,
      });
      reset();
      onOpenChange(false);
    } catch {
      toast({
        variant: 'destructive',
        title: 'Update not applied',
        description: 'Nothing was changed. Check your connection, then go back and preview again.',
      });
      setStep('review');
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[88dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="uppercase">Update from Claude</DialogTitle>
          <DialogDescription>
            Bring what you planned in a chat into {activeCampaign?.name ?? 'this campaign'}. You choose what changes.
          </DialogDescription>
        </DialogHeader>

        {step === 'input' && (
          <div className="space-y-4">
            <div
              onDragOver={e => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={e => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) readFile(f);
              }}
              className={cn('border-[1.5px] border-dashed p-4 flex items-center gap-3', dragOver ? 'border-ink bg-panel' : 'border-line2')}
            >
              <Upload aria-hidden="true" className="h-4 w-4 text-mute flex-none" />
              <p className="text-sm flex-1 min-w-0">
                {fileName
                  ? <>Loaded <span className="font-mono">{fileName}</span></>
                  : <>Drop the <span className="font-mono">.json</span> file here, or paste it below.</>}
              </p>
              <Button variant="secondary" size="sm" onClick={() => fileInputRef.current?.click()}>Choose file</Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.txt,.md,application/json"
                aria-label="Update file"
                className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) readFile(f); e.target.value = ''; }}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="claude-update-text" className={LABEL}>Update</label>
              <Textarea
                id="claude-update-text"
                value={text}
                onChange={e => { setText(e.target.value); setFileName(null); setError(null); }}
                className="min-h-[180px] font-mono text-[12px] touch:text-[16px]"
              />
              <p className="text-[13px] text-mute">
                The preview shows secrets in full, so turn the screen away from your players.
              </p>
            </div>

            {error && <p role="alert" className="text-sm text-spot">{error}</p>}

            <DialogFooter>
              <Button variant="outline" onClick={() => handleOpenChange(false)}>Cancel</Button>
              <Button onClick={preview} disabled={!text.trim() || loading}>
                {loading && <Loader2 className="animate-spin" />}
                {loading ? 'Loading campaign' : 'Preview'}
              </Button>
            </DialogFooter>
          </div>
        )}

        {step !== 'input' && plan && (
          <div className="space-y-5">
            {plan.otherCampaign && (
              <p role="alert" className="flex gap-2 border-[1.5px] border-spot p-3 text-[15px]">
                <AlertTriangle aria-hidden="true" className="h-4 w-4 flex-none mt-1 text-spot" />
                <span>
                  This update is for “{plan.otherCampaign}”, but “{activeCampaign?.name}” is open, so nothing is ticked.
                  Switch campaigns first, unless this is the right one.
                </span>
              </p>
            )}
            {plan.unnamedCampaign && (
              <p role="alert" className="flex gap-2 border-[1.5px] border-spot p-3 text-[15px]">
                <AlertTriangle aria-hidden="true" className="h-4 w-4 flex-none mt-1 text-spot" />
                <span>
                  This update doesn’t say which campaign it’s for, so nothing is ticked.
                  Check it’s meant for “{activeCampaign?.name}” before you tick anything.
                </span>
              </p>
            )}
            {plan.note &&<p className="text-[16px] whitespace-pre-line">{plan.note}</p>}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm"><strong>{counts.creates}</strong> to add · <strong>{counts.updates}</strong> to change</p>
              {plan.items.length > 0 && (
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={step === 'saving'} onClick={() => setTicked(new Set(plan.items.flatMap(tickKeys)))}>Tick all</Button>
                  <Button variant="outline" size="sm" disabled={step === 'saving'} onClick={() => setTicked(new Set())}>Tick none</Button>
                </div>
              )}
            </div>

            {plan.items.length === 0 && (
              <p className="italic text-mute">Nothing to change. The campaign already matches this update.</p>
            )}

            {UPDATE_KIND_ORDER.map(kind => {
              const items = plan.items.filter(i => i.kind === kind);
              return items.length > 0 && (
                <section key={kind}>
                  <h3 className={cn(LABEL, 'pb-1.5 border-b-[1.5px] border-ink')}>{UPDATE_KIND_LABEL[kind]}</h3>
                  <ul>
                    {items.map(item => (
                      <ItemRow key={item.key} item={item} ticked={ticked} disabled={step === 'saving'} onToggle={toggle} />
                    ))}
                  </ul>
                </section>
              );
            })}

            {plan.problems.length > 0 && (
              <section className="space-y-1">
                <h3 className={LABEL}>Couldn’t use</h3>
                <ul className="list-disc pl-5 text-[14px] text-mute">
                  {plan.problems.map((p, i) => <li key={i}>{p}</li>)}
                </ul>
              </section>
            )}
            {plan.unchanged.length > 0 && (
              <p className="text-[13px] text-mute">Already up to date: {plan.unchanged.join(', ')}.</p>
            )}
            {step === 'saving' && (
              <p className="text-[13px] text-mute">
                Saving. If the connection has dropped you can close this; the update finishes when you are back online.
              </p>
            )}

            <DialogFooter>
              <Button variant="outline" onClick={() => setStep('input')} disabled={step === 'saving'}>Back</Button>
              <Button onClick={save} disabled={step === 'saving' || total === 0}>
                {step === 'saving' && <Loader2 className="animate-spin" />}
                Apply {total}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex gap-1.5 text-[13px] text-mute">
      <AlertTriangle aria-hidden="true" className="h-3 w-3 flex-none mt-[4px]" />
      <span>{children}</span>
    </p>
  );
}

function ItemRow({
  item, ticked, disabled, onToggle,
}: {
  item: UpdateItem;
  ticked: ReadonlySet<string>;
  disabled: boolean;
  onToggle: (key: string) => void;
}) {
  const isNew = item.id === null;
  const box = (key: string, label: string) => (
    <input
      type="checkbox"
      aria-label={label}
      checked={ticked.has(key)}
      disabled={disabled}
      onChange={() => onToggle(key)}
      className={CHECKBOX}
    />
  );
  return (
    <li className="py-3 border-b border-line space-y-2">
      <div className="flex gap-3">
        {isNew && box(item.key, `Add ${item.name}`)}
        <span className="flex-1 min-w-0 font-body text-[17px] font-semibold">{item.name}</span>
        <span className="font-mono text-[11px] tracking-[0.12em] uppercase text-mute pt-1">{isNew ? 'New' : 'Changes'}</span>
      </div>
      {item.warnings.map((w, i) => <Warning key={i}>{w}</Warning>)}
      {item.changes.length > 0 && (
        <ul className={cn('space-y-2.5', isNew && 'pl-7')}>
          {item.changes.map(c => (
            <li key={c.key} className="flex gap-3">
              {!isNew && box(c.key, `Change ${c.label} on ${item.name}`)}
              <ChangeText change={c} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function ChangeText({ change: c }: { change: UpdateChange }) {
  const value = 'text-[15px] leading-snug whitespace-pre-line break-words max-h-48 overflow-y-auto';
  return (
    <div className="min-w-0 flex-1 space-y-0.5">
      <p className={LABEL}>{c.label}</p>
      {c.before !== undefined && <p className={cn(value, 'text-mute line-through')}><span className="sr-only">Before: </span>{c.before}</p>}
      {c.after !== undefined
        ? <p className={value}>{c.before !== undefined && <span className="sr-only">After: </span>}{c.after}</p>
        : <p className="text-[15px] italic text-mute">Cleared</p>}
      {c.warning && <Warning>{c.warning}</Warning>}
    </div>
  );
}
