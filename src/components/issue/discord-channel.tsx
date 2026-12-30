'use client';

import * as React from 'react';
import { deleteField, doc } from 'firebase/firestore';
import { Loader2 } from 'lucide-react';
import { connectDiscord } from '@/app/actions';
import { MonoLabel } from '@/components/shared/section-header';
import { idTokenFor, useFirestore, useUser, type WithId } from '@/firebase';
import { updateDocumentNonBlocking } from '@/firebase/non-blocking-updates';
import type { Campaign } from '@/lib/types';

const small = 'tap font-mono font-bold text-[12px] tracking-[0.14em] hover:text-spot disabled:opacity-50';

/**
 * Which Discord channel a campaign's recaps or jobs go to, and the box to connect one.
 * They are separate webhooks: a job board is a forum, and a recap can't be posted to one.
 *
 * The webhook address passes through here once, on its way to the server, which
 * hands back an encrypted copy to save. It is never shown again or stored plain.
 */
export function DiscordChannel({ campaign, slot, disabled }: {
  campaign: WithId<Campaign>;
  slot: 'discord' | 'discordJobs';
  disabled: boolean;
}) {
  const { user } = useUser();
  const firestore = useFirestore();
  const [address, setAddress] = React.useState('');
  const [changing, setChanging] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);

  const save = (discord: Campaign['discord'] | null) => {
    if (!user) return;
    updateDocumentNonBlocking(doc(firestore, 'users', user.uid, 'campaigns', campaign.id), { [slot]: discord ?? deleteField() })
      .catch(() => setProblem('The change didn’t save. Try again.'));
  };

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || disabled || !address.trim()) return;
    // The dev server over the home network is plain http: anyone on the wifi could read it.
    if (!window.isSecureContext) {
      setProblem('This page isn’t on a secure connection. Connect Discord from the live site, or from localhost on your computer.');
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const { data, error } = await connectDiscord(await idTokenFor(user), campaign.id, address);
      if (!data) { setProblem(error ?? 'Could not connect to Discord.'); return; }
      save(data);
      setAddress('');
      setChanging(false);
    } catch {
      setProblem('The connection dropped. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const connected = campaign[slot];
  return (
    <section aria-label="Discord channel" className="border-[1.5px] border-line2 p-4 flex flex-col gap-3 min-w-0">
      {connected && (
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
          <p className="text-[16px] min-w-0 [overflow-wrap:anywhere]">
            {campaign.name} posts {slot === 'discordJobs' ? 'jobs' : 'recaps'} through the webhook <strong>{connected.webhookName}</strong>.
          </p>
          <span className="flex gap-5">
            <button type="button" disabled={disabled || busy} onClick={() => { setChanging(c => !c); setAddress(''); setProblem(null); }} className={small}>
              {changing ? 'KEEP THIS ONE' : 'CHANGE'}
            </button>
            <button type="button" disabled={disabled || busy} onClick={() => { setChanging(false); setAddress(''); save(null); }} className={small}>
              DISCONNECT
            </button>
          </span>
        </div>
      )}
      {(!connected || changing) && (
        <form onSubmit={connect} className="flex flex-col gap-2 min-w-0">
          {!connected && <MonoLabel>Not connected</MonoLabel>}
          <label className="flex flex-col gap-2 text-[16px]">
            <span>
              Paste a webhook address from {campaign.name}’s own server. In Discord: Server Settings, Integrations,
              Webhooks. Name it after the group, so you can tell them apart here.
              {slot === 'discordJobs' && ' Its channel must be a forum, with “Require people to select tags” turned off.'}
            </span>
            {/* A password field: the DM's screen may be in view of the players. */}
            <input
              type="password"
              value={address}
              onChange={e => setAddress(e.target.value)}
              disabled={busy || disabled}
              autoComplete="off"
              data-1p-ignore=""
              data-lpignore="true"
              placeholder="https://discord.com/api/webhooks/…"
              className="w-full h-[42px] bg-panel border-[1.5px] border-line2 px-3 text-[16px] outline-none focus:border-ink"
            />
          </label>
          <button
            type="submit"
            disabled={busy || disabled || !address.trim()}
            className="self-start h-10 px-4 inline-flex items-center gap-2 border-[1.5px] border-ink font-mono font-bold text-[12px] tracking-[0.14em] disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            CONNECT
          </button>
        </form>
      )}
      {problem && <p role="alert" className="text-[16px] text-spot">{problem}</p>}
    </section>
  );
}
