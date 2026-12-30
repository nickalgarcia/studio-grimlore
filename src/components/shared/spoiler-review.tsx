'use client';

import * as React from 'react';
import { useCampaign } from '@/components/campaign/campaign-provider';
import { MonoLabel } from '@/components/shared/section-header';
import { Checkbox } from '@/components/ui/checkbox';
import { useScenes } from '@/firebase';
import { spoilerChecker, type SpoilerFlag, type SpoilerSources } from '@/lib/spoiler-check';

export type SpoilerReviewState = {
  flags: SpoilerFlag[];
  partial: boolean;
  concern: string;
  ok: boolean;
  setOk: (ok: boolean) => void;
};

/**
 * The check in front of anything that goes to the players' Discord: flags the
 * lines close to a hidden field, and holds the post until the DM ticks them off.
 *
 * Pass memoized `playedScenes` and `earlierIssues`: reading the campaign is the
 * slow part of the check, and a new array on every keystroke would repeat it.
 */
export function useSpoilerReview({
  texts, speaker, playedScenes, earlierIssues, incomplete,
}: Pick<SpoilerSources, 'playedScenes' | 'earlierIssues'> & {
  texts: readonly string[];
  /** Who the text is from, when it is in their own voice. */
  speaker?: string;
  /** The caller's own sources haven't all loaded. */
  incomplete: boolean;
}): SpoilerReviewState {
  const { activeCampaign, codex, threads, prep, prepLoading, prepFailed } = useCampaign();
  const { data: scenes } = useScenes(activeCampaign?.id);
  const { npcs, factions, characters, locations } = codex.raw;
  // Still loading and failed to load look the same, and both mean the check has gaps.
  const partial = !npcs || !factions || !characters || !locations || !threads || !scenes
    || prepLoading || prepFailed || incomplete;

  const check = React.useMemo(() => spoilerChecker({
    npcs: npcs ?? [], factions: factions ?? [], characters: characters ?? [], locations: locations ?? [],
    threads: threads ?? [], scenes: scenes ?? [],
    playedScenes,
    nextScenes: prep?.prep?.scenes ?? [],
    earlierIssues,
  }), [npcs, factions, characters, locations, threads, scenes, playedScenes, prep, earlierIssues]);
  const text = JSON.stringify(texts);
  const flags = React.useMemo(() => check(JSON.parse(text) as string[], speaker), [check, text, speaker]);

  // The tick is for the lines that were showing: any change to them asks again.
  const concern = partial || flags.length ? JSON.stringify([partial, flags]) : '';
  const [cleared, setCleared] = React.useState('');
  return { flags, partial, concern, ok: !concern || cleared === concern, setOk: ok => setCleared(ok ? concern : '') };
}

export function SpoilerReview({ review, disabled }: { review: SpoilerReviewState; disabled: boolean }) {
  const { flags, partial, concern, ok, setOk } = review;
  if (!concern) {
    return (
      <p className="text-[15px] text-mute">
        Nothing matches the wording of your hidden notes. The check can’t catch a secret told in other words, so read it through.
      </p>
    );
  }
  return (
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
          onCheckedChange={c => setOk(c === true)}
          disabled={disabled}
          className="mt-1"
        />
        I’ve checked, and the players can know all of this.
      </label>
    </section>
  );
}
