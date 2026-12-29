'use client';

import * as React from 'react';
import { Search, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCampaign } from '@/components/campaign/campaign-provider';
import { CodexEntryDialog } from '@/components/codex/codex-entry-dialog';
import { useToast } from '@/hooks/use-toast';
import { captureLinks } from '@/lib/mentions';
import { issueTitle, recapOf } from '@/lib/issues';
import { CONDITION_EFFECTS, CONDITIONS, conditionAnchor } from '@/lib/conditions';
import { ruleAnchor } from '@/lib/core-rules';
import {
  DISPLAY_KIND, GLYPH, glyphFor, issueHref, pageHref, pageKindOf, rulesHref, type PageKind,
} from '@/lib/pages';
import { cn } from '@/lib/utils';
import type { CodexKind, Faction } from '@/lib/types';

const MAX_RESULTS = 7;

type Row = {
  key: string;
  glyph: string;
  title: string;
  subtitle?: string;
  type: string;
  run: () => void;
};

type Candidate = {
  key: string;
  glyph: string;
  title: string;
  subtitle?: string;
  type: string;
  href: string;
  /** Searched after the title, at a lower score: recap text, descriptions. */
  body?: string;
  /** `body` is hidden on the page (wants, knows), so results must not quote it. */
  bodyHidden?: boolean;
};

/**
 * Title matches outrank body matches; within titles, a prefix beats a word
 * start beats anywhere. Zero means no match.
 */
function score(c: Candidate, q: string): number {
  const t = c.title.toLowerCase();
  if (t.startsWith(q)) return 4;
  if (t.split(/[\s'’-]+/).some(w => w.startsWith(q))) return 3;
  if (t.includes(q)) return 2;
  if (c.subtitle?.toLowerCase().includes(q)) return 1.5;
  if (c.body?.toLowerCase().includes(q)) return 1;
  return 0;
}

/** A window of body text around the match, so a recap hit says why it matched. */
function snippetAround(text: string, q: string, radius = 48): string {
  const i = text.toLowerCase().indexOf(q);
  if (i === -1) return '';
  const start = Math.max(0, i - radius);
  const end = Math.min(text.length, i + q.length + radius);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`;
}

/** Kinds a page can be started for from the no-results state. */
const NEW_PAGE_KINDS: { kind: CodexKind; label: string }[] = [
  { kind: 'npc', label: 'person' },
  { kind: 'party', label: 'party member' },
  { kind: 'place', label: 'place' },
  { kind: 'faction', label: 'faction' },
];

/**
 * The always-visible field that replaced the ⌘K Spotlight modal.
 *
 * Two modes, chosen by the first character: search (the default), or `+` to
 * capture a note to the next issue's notes, from any screen.
 *
 * On a phone the field is behind a search button and opens over the whole
 * header row, with a NOTE button, since `+` is two keyboards deep there.
 */
export function CommandBar() {
  const router = useRouter();
  const { toast } = useToast();
  const { activeCampaign, codex, threads, issues, rules, matcher, live, nextIssueNumber } = useCampaign();

  const inputRef = React.useRef<HTMLInputElement>(null);
  const [value, setValue] = React.useState('');
  const [focused, setFocused] = React.useState(false);
  const [highlight, setHighlight] = React.useState(0);
  /** Phones only: the field is showing over the header. Ignored from `md` up. */
  const [barOpen, setBarOpen] = React.useState(false);

  // Stub for creating a page until the inline-editing designs land.
  const [newPage, setNewPage] = React.useState<{ kind: CodexKind; name: string } | null>(null);
  // Stable identity matters: the dialog resets its form whenever `initial` changes.
  const newPageInitial = React.useMemo(() => (newPage ? { name: newPage.name } : null), [newPage]);

  const capturing = value.startsWith('+');
  const captureText = capturing ? value.slice(1).trim() : '';
  const q = capturing ? '' : value.trim().toLowerCase();

  const reset = React.useCallback(() => {
    setValue('');
    setHighlight(0);
    setBarOpen(false);
    inputRef.current?.blur();
  }, []);

  // iOS only raises the keyboard when focus() runs inside the tap itself, before
  // a re-render, so the closed bar is transparent rather than display: none.
  const openBar = React.useCallback(() => {
    setBarOpen(true);
    inputRef.current?.focus();
  }, []);

  const startNote = () => {
    setValue(v => (v.startsWith('+') ? v : `+ ${v}`));
    inputRef.current?.focus();
  };

  const go = React.useCallback((href: string) => {
    reset();
    router.push(href);
  }, [reset, router]);

  // ── Shortcuts: `/` when not already typing, and ⌘K / Ctrl-K anywhere. ──
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openBar();
        inputRef.current?.select();
        return;
      }
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      const typing = !!el && (
        el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable
      );
      if (typing) return;
      e.preventDefault();
      openBar();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openBar]);

  // ── Search index. Rebuilt when the data changes, not per keystroke. ──
  const candidates = React.useMemo<Candidate[]>(() => {
    const out: Candidate[] = [];
    for (const e of codex.entries) {
      const kind = pageKindOf(e.kind);
      if (!kind) continue;
      out.push({
        key: `${kind}:${e.id}`,
        glyph: glyphFor(kind),
        title: e.name,
        subtitle: e.where,
        type: DISPLAY_KIND[kind],
        href: pageHref({ kind, id: e.id }),
        body: [e.wants, e.knows].filter(Boolean).join(' '),
        bodyHidden: true,
      });
    }
    for (const t of threads ?? []) {
      out.push({
        key: `thread:${t.id}`,
        glyph: GLYPH.thread,
        title: t.title,
        subtitle: t.note || t.status.toUpperCase(),
        type: 'THREAD',
        href: pageHref({ kind: 'thread' as PageKind, id: t.id }),
      });
    }
    for (const s of issues) {
      out.push({
        key: `issue:${s.id}`,
        glyph: GLYPH.issue,
        title: `#${s.sessionNumber} ${issueTitle(s)}`,
        subtitle: s.logline,
        type: 'RECAP',
        href: issueHref(s.sessionNumber),
        body: recapOf(s),
      });
    }
    for (const r of rules) {
      out.push({
        key: `rule:${r.id}`,
        glyph: GLYPH.rule,
        title: r.title,
        subtitle: r.kind === 'house' ? 'House rule' : `5e core · ${r.ref ?? ''}`,
        type: 'RULE',
        href: rulesHref({ anchor: ruleAnchor(r.id) }),
        body: r.text,
      });
    }
    for (const c of CONDITIONS) {
      out.push({
        key: `cond:${c}`,
        glyph: GLYPH.rule,
        title: c,
        subtitle: CONDITION_EFFECTS[c],
        type: 'CONDITION',
        href: rulesHref({ anchor: conditionAnchor(c) }),
      });
    }
    return out;
  }, [codex.entries, threads, issues, rules]);

  const rows = React.useMemo<Row[]>(() => {
    if (capturing || !q) return [];

    const matches = candidates
      .map(c => ({ c, s: score(c, q) }))
      .filter(m => m.s > 0)
      .sort((a, b) => b.s - a.s || a.c.title.localeCompare(b.c.title))
      .slice(0, MAX_RESULTS - 1)
      .map(({ c, s }): Row => ({
        key: c.key,
        glyph: c.glyph,
        title: c.title,
        // A body-only match explains itself with the matching text.
        subtitle: s === 1 && c.body
          ? (c.bodyHidden ? 'Found in what they want or know' : snippetAround(c.body, q))
          : c.subtitle,
        type: c.type,
        run: () => go(c.href),
      }));

    const name = value.trim();
    const out = matches.length > 0 ? matches : NEW_PAGE_KINDS.map(({ kind, label }): Row => ({
      key: `new:${kind}`,
      glyph: '+',
      title: `New ${label} “${name}”`,
      subtitle: 'Start a page for it',
      type: 'NEW',
      run: () => { reset(); setNewPage({ kind, name }); },
    }));

    // Anything the Rulebook doesn't cover goes to the co-pilot, the one place
    // AI lives. It opens with the question typed in, not sent: sending costs.
    out.push({
      key: 'ask-copilot',
      glyph: GLYPH.copilot,
      title: `Ask the co-pilot: “${name}”`,
      subtitle: 'Opens the Table with the question ready to send',
      type: 'CO-PILOT',
      run: () => go(`/table?ask=${encodeURIComponent(name)}`),
    });
    return out;
  }, [capturing, q, value, candidates, go, reset]);

  const noMatches = rows.length > 0 && rows[0].type === 'NEW';
  const captureLinked = React.useMemo(
    () => (captureText ? captureLinks(captureText, matcher) : []),
    [captureText, matcher],
  );

  React.useEffect(() => { setHighlight(0); }, [q, capturing]);

  const doCapture = () => {
    if (!captureText || !activeCampaign) return;
    live.addCapture(captureText, captureLinked);
    const linked = captureLinked.length ? ` · LINKED ${captureLinked.join(' · ').toUpperCase()}` : '';
    toast({ title: `CAPTURED TO #${nextIssueNumber}${linked}` });
    reset();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      reset();
      return;
    }
    if (capturing) {
      if (e.key === 'Enter') { e.preventDefault(); doCapture(); }
      return;
    }
    if (rows.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlight(h => (h + 1) % rows.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight(h => (h - 1 + rows.length) % rows.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      rows[Math.min(highlight, rows.length - 1)]?.run();
    }
  };

  const open = focused && value.trim().length > 0;
  const listId = 'command-results';

  return (
    <>
    <button
      type="button"
      onClick={openBar}
      aria-label="Search or capture a note"
      className="md:hidden ml-auto flex-none w-10 h-10 flex items-center justify-center border-[1.5px] border-line2"
    >
      <Search className="h-5 w-5" aria-hidden="true" />
    </button>
    <div
      className={cn(
        'max-md:absolute max-md:inset-0 max-md:z-10 max-md:flex max-md:px-3 max-md:bg-bg max-md:items-center max-md:gap-2',
        !barOpen && 'max-md:opacity-0 max-md:pointer-events-none',
        'md:relative md:flex-1 md:min-w-0 md:max-w-[620px] md:ml-auto',
      )}
    >
      <div
        className={cn(
          'max-md:flex-1 max-md:min-w-0 h-[42px] flex items-center gap-2 px-3 bg-panel border-[1.5px]',
          capturing ? 'border-spot' : 'border-line2',
        )}
      >
        <span aria-hidden="true" className={cn('font-mono w-4 text-center', capturing ? 'text-spot' : 'text-mute')}>
          {capturing ? '+' : '⌕'}
        </span>
        <input
          ref={inputRef}
          value={value}
          onChange={e => setValue(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => { setFocused(true); setBarOpen(true); }}
          // Tapping away from an empty field puts the phone's header back.
          onBlur={() => { setFocused(false); if (!value.trim()) setBarOpen(false); }}
          placeholder="Search anything — or start with + to capture a note"
          aria-label="Search, or start with + to capture a note"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && !capturing && rows[highlight] ? `cmd-${rows[highlight].key}` : undefined}
          autoComplete="off"
          spellCheck={false}
          className="flex-1 min-w-0 bg-transparent outline-none text-[18px] placeholder:text-mute"
        />
        <kbd className="touch:hidden max-md:hidden font-mono text-[11px] px-1.5 border border-line2 text-mute">/</kbd>
      </div>
      {/* preventDefault keeps focus, and so the keyboard, in the field. */}
      {!capturing && (
        <button
          type="button"
          tabIndex={barOpen ? 0 : -1}
          onMouseDown={e => e.preventDefault()}
          onClick={startNote}
          className="md:hidden flex-none h-[42px] px-2.5 border-[1.5px] border-spot text-spot font-mono font-bold text-[12px] tracking-[0.1em]"
        >
          + NOTE
        </button>
      )}
      <button
        type="button"
        aria-label="Close search"
        tabIndex={barOpen ? 0 : -1}
        onMouseDown={e => e.preventDefault()}
        onClick={reset}
        className="md:hidden flex-none w-10 h-[42px] flex items-center justify-center"
      >
        <X className="h-5 w-5" aria-hidden="true" />
      </button>

      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label={capturing ? 'Capture' : 'Search results'}
          className="absolute left-0 right-0 max-md:inset-x-3 top-[48px] max-md:top-[52px] z-50 max-h-[50dvh] md:max-h-[80dvh] overflow-y-auto bg-bg border-2 border-ink shadow-print-sm md:shadow-print"
          // Keep focus in the input so a click doesn't blur and close the list first.
          onMouseDown={e => e.preventDefault()}
        >
          {capturing ? (
            <button
              type="button"
              role="option"
              aria-selected="true"
              onClick={doCapture}
              disabled={!captureText}
              className="w-full text-left px-4 py-3 bg-panel disabled:opacity-60"
            >
              <div className="flex justify-between font-mono text-[11px] font-bold tracking-[0.16em] text-spot">
                <span>{GLYPH.note} CAPTURE TO SESSION {nextIssueNumber} NOTES</span>
                <span className="touch:hidden">ENTER ↵</span><span className="hidden touch:inline">TAP TO SAVE</span>
              </div>
              <div className="text-[19px] mt-1">{captureText || 'Type the note…'}</div>
              {captureLinked.length > 0 && (
                <div className="font-mono text-[11px] tracking-[0.14em] text-mute mt-1">
                  WILL LINK → {captureLinked.join(' · ').toUpperCase()}
                </div>
              )}
            </button>
          ) : (
            <>
              {noMatches && (
                <p className="px-4 py-3 italic text-[15px] text-mute">
                  No page yet. Start with + to capture it as a note.
                </p>
              )}
              {rows.map((r, i) => (
                <button
                  key={r.key}
                  id={`cmd-${r.key}`}
                  type="button"
                  role="option"
                  aria-selected={i === highlight}
                  onClick={r.run}
                  onMouseEnter={() => setHighlight(i)}
                  className={cn(
                    'w-full grid grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 text-left',
                    i === highlight && 'bg-panel',
                  )}
                >
                  <span aria-hidden="true" className="text-center">{r.glyph}</span>
                  <span className="min-w-0">
                    <span className="block font-semibold text-[18px] truncate">{r.title}</span>
                    {r.subtitle && (
                      <span className="block italic text-[15px] text-mute truncate">{r.subtitle}</span>
                    )}
                  </span>
                  <span className={cn('font-mono text-[11px] tracking-[0.14em]', r.type === 'CO-PILOT' ? 'text-holo' : 'text-mute')}>{r.type}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}

      {activeCampaign && (
        <CodexEntryDialog
          open={!!newPage}
          onOpenChange={o => { if (!o) setNewPage(null); }}
          kind={newPage?.kind ?? 'npc'}
          campaignId={activeCampaign.id}
          initial={newPageInitial}
          factions={(codex.raw.factions ?? []) as Faction[]}
          onSaved={id => {
            const kind = newPage && pageKindOf(newPage.kind);
            if (id && kind) router.push(pageHref({ kind, id }));
          }}
        />
      )}
    </div>
    </>
  );
}
