'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Text the players must not read over the DM's shoulder: blurred until tapped,
 * the same treatment the Table gives a scene's secret.
 *
 * Give it a `key` that changes with the entity (and scene), so moving on
 * remounts it and it hides itself again.
 */
export function Reveal({
  label, children, className, buttonClassName,
}: {
  /** What is hidden, e.g. "WANTS". Shown on the button, so never the content itself. */
  label: string;
  children: React.ReactNode;
  className?: string;
  buttonClassName?: string;
}) {
  const [shown, setShown] = React.useState(false);
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <button
        type="button"
        aria-expanded={shown}
        onClick={() => setShown(s => !s)}
        className={cn('tap self-start text-left font-mono font-bold text-[11px] tracking-[0.16em] uppercase hover:text-ink', buttonClassName)}
      >
        {label} · {shown ? 'Tap to hide' : 'Tap to reveal'}
      </button>
      {/* `inert` keeps links inside the hidden text out of the tab order: a
          focused link would show its address in the browser's status bar. */}
      <div
        ref={el => { if (el) el.inert = !shown; }}
        aria-hidden={!shown}
        className={cn('transition-[filter] duration-200', !shown && 'blur-[8px] select-none')}
      >
        {children}
      </div>
    </div>
  );
}
