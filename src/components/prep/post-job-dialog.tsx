'use client';

import * as React from 'react';
import { collection } from 'firebase/firestore';
import { Loader2 } from 'lucide-react';
import { postJobToDiscord } from '@/app/actions';
import { useCampaign } from '@/components/campaign/campaign-provider';
import { DiscordChannel } from '@/components/issue/discord-channel';
import { MonoLabel, SectionHeader } from '@/components/shared/section-header';
import { SpoilerReview, useSpoilerReview } from '@/components/shared/spoiler-review';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { idTokenFor, useCollection, useFirestore, useMemoFirebase, useUser } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { EMPTY_JOB, isRefusedName, JOB_MAX, type DiscordJob } from '@/lib/discord-job';
import { hasRawLinks, mayHavePosted } from '@/lib/discord-recap';
import { GLYPH } from '@/lib/pages';
import type { SessionPrepState } from '@/lib/types';
import { cn } from '@/lib/utils';

const quiet = 'h-10 px-4 border-[1.5px] border-line2 font-mono font-bold text-[12px] tracking-[0.14em] hover:border-ink disabled:opacity-50';
const field = 'w-full bg-panel border-[1.5px] border-line2 px-3 py-2 outline-none focus:border-ink';

/** Prep's way to put a job on the players' board. Nothing leaves the app until the DM posts from the dialog. */
export function JobBoard() {
  const [open, setOpen] = React.useState(false);
  // The dialog can't close while a post is on its way, or its answer would be lost.
  const [posting, setPosting] = React.useState(false);
  // Kept out here so closing the dialog to look something up doesn't lose the draft.
  const [job, setJob] = React.useState<DiscordJob>(EMPTY_JOB);
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader glyph={GLYPH.note} label="Job board" meta="Discord" />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" onClick={() => setOpen(true)} className={quiet}>POST A JOB</button>
        <p className="text-[16px] text-mute">Work the players can take between sessions.</p>
      </div>
      <Dialog open={open} onOpenChange={o => { if (!posting) setOpen(o); }}>
        <DialogContent className="sm:max-w-2xl max-h-[90dvh] overflow-y-auto">
          {/* Mounted only while open, so the extra listeners are too. */}
          <JobForm
            job={job}
            setJob={setJob}
            posting={posting}
            setPosting={setPosting}
            onClose={() => setOpen(false)}
            onPosted={() => { setJob(EMPTY_JOB); setOpen(false); }}
          />
        </DialogContent>
      </Dialog>
    </section>
  );
}

function JobForm({
  job, setJob, posting, setPosting, onClose, onPosted,
}: {
  job: DiscordJob;
  setJob: (j: DiscordJob) => void;
  posting: boolean;
  setPosting: (p: boolean) => void;
  onClose: () => void;
  onPosted: () => void;
}) {
  const { activeCampaign, codex, issues } = useCampaign();
  const { user } = useUser();
  const { toast } = useToast();
  const firestore = useFirestore();
  const [problem, setProblem] = React.useState<string | null>(null);
  // A refusal is about the old webhook, so it goes when a new one is connected.
  React.useEffect(() => setProblem(null), [activeCampaign?.discordJobs?.sealed]);
  const names = React.useId();
  const edit = (change: Partial<DiscordJob>) => {
    setJob({ ...job, ...change });
    // A refusal was about the old text.
    if (!mayHavePosted(problem)) setProblem(null);
  };

  // A job can touch anything played so far, so the check reads every archived prep, not one issue's.
  const prepsRef = useMemoFirebase(() => {
    if (!user || !activeCampaign) return null;
    return collection(firestore, 'users', user.uid, 'campaigns', activeCampaign.id, 'sessionPrep');
  }, [user, firestore, activeCampaign?.id]);
  const { data: preps } = useCollection<SessionPrepState>(prepsRef);
  // `current` is the next issue's, which the check already reads.
  const playedScenes = React.useMemo(
    () => (preps ?? []).filter(p => p.id !== 'current').flatMap(p => p.prep?.scenes ?? []),
    [preps],
  );
  const review = useSpoilerReview({
    texts: [job.from, job.title, job.text],
    speaker: job.from,
    playedScenes,
    earlierIssues: issues,
    // `issues` is an empty list, not null, until the sessions load.
    incomplete: !preps || !codex.raw.sessions,
  });

  const length = job.text.trim().length;
  const empty = !job.title.trim() || !length;
  const fault = length > JOB_MAX.text ? `Discord takes ${JOB_MAX.text.toLocaleString('en-US')} characters. Cut ${(length - JOB_MAX.text).toLocaleString('en-US')}.`
    : isRefusedName(job.from) ? 'Discord doesn’t allow “Discord” or “Clyde” in the name a post is from.'
      : [job.from, job.title, job.text].some(hasRawLinks) ? 'There is still a [[ or ]] in the text. Discord would show whatever is behind it.'
        : null;
  const board = activeCampaign?.discordJobs;

  const send = async () => {
    if (posting || !activeCampaign || !board || empty || fault || !review.ok) return;
    setPosting(true);
    setProblem(null);
    try {
      const { data, error } = await postJobToDiscord(await idTokenFor(user), activeCampaign.id, board.sealed, job);
      if (!data) {
        setProblem(error ?? 'Could not post to Discord.');
        return;
      }
      toast({ title: 'Job posted to Discord' });
      onPosted();
    } catch {
      // The action itself never throws, so the connection to our own server dropped.
      setProblem('The connection dropped. Check the job board before you try again: the job may have posted.');
    } finally {
      setPosting(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <MonoLabel className="text-mute">Job board</MonoLabel>
        <DialogTitle>Post a job</DialogTitle>
        <DialogDescription>
          The players of {activeCampaign?.name ?? 'this campaign'} see exactly what’s below, as a new post in your forum channel.
        </DialogDescription>
      </DialogHeader>

      {activeCampaign && <DiscordChannel campaign={activeCampaign} slot="discordJobs" disabled={posting} />}

      <div className="flex flex-col gap-3 min-w-0">
        <label className="flex flex-col gap-1">
          <MonoLabel className="text-mute">From · optional</MonoLabel>
          <input
            value={job.from}
            onChange={e => edit({ from: e.target.value })}
            list={names}
            maxLength={JOB_MAX.from}
            disabled={posting}
            placeholder="Who put up the notice"
            className={cn(field, 'text-[17px]')}
          />
          <datalist id={names}>
            {(codex.raw.npcs ?? []).map(n => <option key={n.id} value={n.name} />)}
          </datalist>
        </label>
        <label className="flex flex-col gap-1">
          <MonoLabel className="text-mute">Title</MonoLabel>
          <input
            value={job.title}
            onChange={e => edit({ title: e.target.value })}
            maxLength={JOB_MAX.title}
            disabled={posting}
            placeholder="Wanted: strong stomachs"
            className={cn(field, 'font-semibold text-[18px]')}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="flex justify-between gap-3">
            <MonoLabel className="text-mute">The job</MonoLabel>
            <MonoLabel className={length > JOB_MAX.text ? 'text-spot' : 'text-mute'}>
              {length.toLocaleString('en-US')} / {JOB_MAX.text.toLocaleString('en-US')}
            </MonoLabel>
          </span>
          <textarea
            value={job.text}
            onChange={e => edit({ text: e.target.value })}
            rows={8}
            disabled={posting}
            className={cn(field, 'text-[17px] leading-[1.5] resize-y')}
          />
        </label>
      </div>

      {!empty && <SpoilerReview review={review} disabled={posting} />}

      <p role="alert" className={cn('text-[16px] text-spot', !(problem || fault) && 'hidden')}>{fault ?? problem}</p>

      <div className="flex flex-wrap gap-2 justify-end">
        <button type="button" onClick={onClose} disabled={posting} className={quiet}>CLOSE</button>
        <button
          type="button"
          onClick={send}
          disabled={posting || !board || empty || !!fault || !review.ok}
          className="h-10 px-5 inline-flex items-center gap-2 bg-spot text-spot-on font-headline font-black text-[18px] uppercase disabled:opacity-50"
        >
          {posting && <Loader2 className="h-4 w-4 animate-spin" />}
          Post it
        </button>
      </div>
    </>
  );
}
