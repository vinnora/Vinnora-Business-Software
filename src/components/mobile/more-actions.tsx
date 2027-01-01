'use client';

import { useState } from 'react';
import { ChevronDown, MoreHorizontal } from 'lucide-react';

/** A record's less-used buttons: in the row on larger screens, behind "More" on a phone. Not shown when there are none. */
export function MoreActions({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className={`peer desk:contents phone:order-2 phone:w-full phone:flex-wrap phone:gap-2 phone:border-t phone:border-line phone:pt-3 phone:empty:hidden ${open ? 'phone:flex' : 'phone:hidden'}`}>{children}</div>
      <button type="button" className="btn-secondary order-1 peer-empty:hidden desk:hidden" aria-expanded={open} aria-label="More actions" onClick={() => setOpen(!open)}>
        <MoreHorizontal className="h-5 w-5" />
      </button>
    </>
  );
}

/** A card whose body is folded on a phone until its heading is tapped; always open on larger screens. */
export function PhoneFold({ heading, actions, children }: { heading: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="card">
      <div className={`relative flex items-center gap-2 border-line px-4 py-2.5 phone:py-3.5 desk:border-b ${open ? 'phone:border-b' : ''}`}>
        {heading}
        <div className="relative z-10 ml-auto flex items-center gap-1">{actions}</div>
        {/* The whole heading row is the tap target. */}
        <button type="button" className="desk:hidden after:absolute after:inset-0" aria-expanded={open} aria-label={open ? 'Hide' : 'Show'} onClick={() => setOpen(!open)}>
          <ChevronDown className={`h-4 w-4 text-muted transition ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
      <div className={open ? undefined : 'phone:hidden'}>{children}</div>
    </section>
  );
}
