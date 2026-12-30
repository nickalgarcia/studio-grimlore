'use client';

import * as React from 'react';
import { doc } from 'firebase/firestore';
import { Loader2 } from 'lucide-react';
import { postRecapToDiscord } from '@/app/actions';
import { useCampaign } from '@/components/campaign/campaign-provider';
import { DiscordChannel } from '@/components/issue/discord-channel';
import { MonoLabel } from '@/components/shared/section-header';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  idTokenFor, useDoc, useFirestore, useMemoFirebase, useScenes, useSessionWriter, useUser, type WithId,
} from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { DISCORD_MAX, hasRawLinks, recapForDiscord, type DiscordRecap } from '@/lib/discord-recap';
import { issueLabel } from '@/lib/issues';
import { spoilerChecker } from '@/lib/spoiler-check';
import type { Session, SessionPrepState } from '@/lib/types';
import { cn } from '@/lib/utils';

const quiet = 'h-10 px-4 border-[1.5px] border-line2 font-mono font-bold text-[12px] tracking-[0.14em] hover:border-ink disabled:opacity-50';
const field = 'w-full bg-panel border-[1.5px] border-line2 px-3 py-2 outline-none focus:border-ink';

const postedOn = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase();

/** The button under a published recap. Nothing leaves the app until the DM posts from the dialog. */
export function PostRecap({ issue }: { issue: WithId<Session> }) {
  const [open, setOpen] = React.useState(false);
  // The dialog can't close while a post is on its way, or its answer would be lost.
  const [posting, setPosting] = React.useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={() => setOpen(true)} className={quiet}>
        {issue.discordPostedAt ? 'POST TO DISCORD AGAIN' : 'POST TO DISCORD'}
      </button>
      {issue.discordPostedAt && <MonoLabel className="text-mute">Posted {postedOn(issue.discordPostedAt)}</MonoLabel>}
      <Dialog open={open} onOpenChange={o => { if (!posting) setOpen(o); }}>
        <DialogContent className="sm:max-w-2xl max-h-[90dvh] overflow-y-auto">
          {/* Mounted only while open: a fresh copy of the recap, and no extra listeners otherwise. */}
          <PostForm issue={issue} posting={posting} setPosting={setPosting} onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PostForm({
  issue, posting, setPosting, onDone,
}: {
  issue: WithId<Session>;
  posting: boolean;
  setPosting: (p: boolean) => void;
  onDone: () => void;
}) {
  const { activeCampaign, codex, threads, issues, prep, prepLoading, prepFailed } = useCampaign();
  const { user } = useUser();
  const { toast } = useToast();
  const firestore = useFirestore();
  const { updateSession } = useSessionWriter(activeCampaign?.id);
  const [post, setPost] = React.useState<DiscordRecap>(() => recapForDiscord(issue, activeCampaign?.name ?? ''));
  const [problem, setProblem] = React.useState<string | null>(null);

  // Every hidden field the check reads, including this issue's archived prep.
  const { data: scenes } = useScenes(activeCampaign?.id);
  const playedRef = useMemoFirebase(() => {
    if (!user || !activeCampaign) return null;
    return doc(firestore, 'users', user.uid, 'campaigns', activeCampaign.id, 'sessionPrep', `s${issue.sessionNumber}`);
  }, [user, firestore, activeCampaign?.id, issue.sessionNumber]);
  const { data: played, isLoading: playedLoading, error: playedError } = useDoc<SessionPrepState>(playedRef);

  const { npcs, factions, characters, locations } = codex.raw;
  // Still loading and failed to load look the same, and both mean the check has gaps.
  const partial = !npcs || !factions || !characters || !locations || !threads || !scenes
    || prepLoading || prepFailed || playedLoading || !!playedError;

  const check = React.useMemo(() => spoilerChecker({
    npcs: npcs ?? [], factions: factions ?? [], characters: characters ?? [], locations: locations ?? [],
    threads: threads ?? [], scenes: scenes ?? [],
    playedScenes: played?.prep?.scenes ?? [],
    nextScenes: prep?.prep?.scenes ?? [],
    earlierIssues: issues.filter(i => i.sessionNumber < issue.sessionNumber),
  }), [npcs, factions, characters, locations, threads, scenes, played, prep, issues, issue.sessionNumber]);
  const flags = React.useMemo(() => check([post.title, post.text]), [check, post.title, post.text]);

  // The tick is for the lines that were showing: any change to them asks again.
  const concern = partial || flags.length ? JSON.stringify([partial, flags]) : '';
  const [cleared, setCleared] = React.useState('');
  const ok = !concern || cleared === concern;

  const length = post.text.trim().length;
  const fault = !post.title.trim() || !length ? 'The title and the recap both need some text.'
    : length > DISCORD_MAX.text ? `Discord takes ${DISCORD_MAX.text.toLocaleString('en-US')} characters. Cut ${(length - DISCORD_MAX.text).toLocaleString('en-US')}.`
      : hasRawLinks(post.title) || hasRawLinks(post.text) ? 'There is still a [[ or ]] in the text. Discord would show whatever is behind it.'
        : null;

  const send = async () => {
    if (posting || !activeCampaign?.discord || fault || !ok) return;
    setPosting(true);
    setProblem(null);
    try {
      const { data, error } = await postRecapToDiscord(await idTokenFor(user), activeCampaign.id, activeCampaign.discord.sealed, post);
      if (!data) {
        setProblem(error ?? 'Could not post to Discord.');
        return;
      }
      // Only a reminder. If it doesn't save, the post is still up. Not awaited:
      // offline, a Firestore write never settles.
      void updateSession(issue.id, { discordPostedAt: new Date().toISOString() }).catch(() => {});
      toast({ title: 'Posted to Discord' });
      onDone();
    } catch {
      // The action itself never throws, so the connection to our own server dropped.
      setProblem('The connection dropped. Check the channel before you try again: the recap may have posted.');
    } finally {
      setPosting(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <MonoLabel className="text-mute">{issueLabel(issue.sessionNumber)}</MonoLabel>
        <DialogTitle>Post to Discord</DialogTitle>
        <DialogDescription>
          The players of {activeCampaign?.name ?? 'this campaign'} see exactly what’s below. Changes here don’t change the recap in the app.
        </DialogDescription>
      </DialogHeader>

      {activeCampaign && <DiscordChannel campaign={activeCampaign} disabled={posting} />}

      {issue.discordPostedAt && (
        <p className="text-[16px]">This recap was already posted on {postedOn(issue.discordPostedAt)}. Posting again adds a second message.</p>
      )}

      <div className="flex flex-col gap-3 min-w-0">
        <p className="font-semibold text-[15px]">{post.header}</p>
        <label className="flex flex-col gap-1">
          <MonoLabel className="text-mute">Title</MonoLabel>
          <input
            value={post.title}
            onChange={e => setPost({ ...post, title: e.target.value })}
            maxLength={DISCORD_MAX.title}
            disabled={posting}
            className={cn(field, 'font-semibold text-[18px]')}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="flex justify-between gap-3">
            <MonoLabel className="text-mute">Recap</MonoLabel>
            <MonoLabel className={length > DISCORD_MAX.text ? 'text-spot' : 'text-mute'}>
              {length.toLocaleString('en-US')} / {DISCORD_MAX.text.toLocaleString('en-US')}
            </MonoLabel>
          </span>
          <textarea
            value={post.text}
            onChange={e => setPost({ ...post, text: e.target.value })}
            rows={12}
            disabled={posting}
            className={cn(field, 'text-[17px] leading-[1.5] resize-y')}
          />
        </label>
      </div>

      {concern ? (
        <section aria-label="Possible spoilers" className="border-[1.5px] border-ink p-4 flex flex-col gap-3">
          {flags.length > 0 && (
            <>
              <MonoLabel>Possible spoilers · {flags.length}</MonoLabel>
              <ul className="flex flex-col gap-3 max-h-[220px] overflow-y-auto">
                {flags.map((f, i) => (
                  <li key={i} className="flex flex-col gap-0.5">
                    <span className="text-[16px]">{f.sentence}</span>
                    <span className="font-mono text-[11px] tracking-[0.08em] text-mute">CLOSE TO: {f.labels.join(', ')}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {partial && <p className="text-[16px]">The app hasn’t loaded all of your hidden notes, so this check has gaps.</p>}
          <label className="flex items-start gap-2.5 text-[16px] cursor-pointer">
            <Checkbox
              checked={ok}
              onCheckedChange={c => setCleared(c === true ? concern : '')}
              disabled={posting}
              className="mt-1"
            />
            I’ve checked, and the players can know all of this.
          </label>
        </section>
      ) : (
        <p className="text-[15px] text-mute">
          Nothing matches the wording of your hidden notes. The check can’t catch a secret told in other words, so read it through.
        </p>
      )}

      <p role="alert" className={cn('text-[16px] text-spot', !(problem || fault) && 'hidden')}>{problem ?? fault}</p>

      <div className="flex flex-wrap gap-2 justify-end">
        <button type="button" onClick={onDone} disabled={posting} className={quiet}>CANCEL</button>
        <button
          type="button"
          onClick={send}
          disabled={posting || !activeCampaign?.discord || !!fault || !ok}
          className="h-10 px-5 inline-flex items-center gap-2 bg-spot text-spot-on font-headline font-black text-[18px] uppercase disabled:opacity-50"
        >
          {posting && <Loader2 className="h-4 w-4 animate-spin" />}
          Post it
        </button>
      </div>
    </>
  );
}
