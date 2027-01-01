'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { MASCOT_EVENT, type MascotReaction } from '@/lib/mascot-events';
import { Pangolin, type PangolinMood } from './pangolin-mood';

/**
 * The pangolin companion: lives in a corner of every app page and keeps itself busy like a desk pet.
 * While you work it breathes, looks around and wanders a little; when you stop it gets bored, has a
 * snack of bugs and falls asleep, and it wakes with a start when you come back. Hover, click or drag
 * it and it reacts; saves and errors anywhere make it cheer or droop (lib/mascot-events).
 * Each person can tuck it away; a small tab brings it back. Remembered in this browser.
 */
type Activity = 'idle' | 'look' | 'wander' | 'bored' | 'eating' | 'sleeping' | 'happy' | 'excited' | 'sad' | 'startled';

/** How each activity looks: the mood picture, its movement, and whether the mood's effects show. */
const LOOK: Record<Activity, { mood: PangolinMood; motion: string | null; effects: boolean }> = {
  idle: { mood: 'happy', motion: 'pg-breathe', effects: false },
  look: { mood: 'curious', motion: 'pg-look', effects: false },
  wander: { mood: 'curious', motion: 'pg-walk', effects: true },
  bored: { mood: 'sad', motion: 'pg-sigh', effects: false },
  eating: { mood: 'eating', motion: 'pg-munch', effects: false },
  sleeping: { mood: 'sleeping', motion: 'pg-breathe', effects: true },
  happy: { mood: 'happy', motion: 'pg-sway', effects: true },
  excited: { mood: 'excited', motion: 'pg-hop', effects: true },
  sad: { mood: 'sad', motion: 'pg-droop', effects: true },
  startled: { mood: 'excited', motion: 'pg-startle', effects: false },
};

/**
 * Animated clips of the official character, frame by frame, as they are made (public/mascot/clips).
 * An activity with a clip plays it instead of the still with CSS movement.
 */
const CLIPS: Partial<Record<Activity, string>> = {};

const LINES: Partial<Record<Activity, string[]>> = {
  bored: ['Quiet day…', 'Hmm. Anyone there?', '*yawn*'],
  eating: ['Snack break!', 'Crunchy bugs. Yum.'],
  excited: ['Hi there!', 'Wheee!', 'You’re doing great!', 'Let’s close some deals!'],
  startled: ['Oh! You’re back!', 'I was just resting my eyes…'],
  look: ['What’s this?', 'Hmm…'],
};
const pick = (a: string[] | undefined) => (a?.length ? a[Math.floor(Math.random() * a.length)] : undefined);

/** Seconds without any input before each idle stage. */
const BORED_AFTER = 35;
const EAT_AFTER = 75;
const SLEEP_AFTER = 150;

const STORE = 'vinnora.mascot';
type Saved = { hidden?: boolean; right?: number; bottom?: number };
const load = (): Saved => {
  try {
    return JSON.parse(localStorage.getItem(STORE) || '{}') as Saved;
  } catch {
    return {};
  }
};
const save = (s: Saved) => {
  try {
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    /* private mode */
  }
};

export function MascotCompanion({ raised = false }: { raised?: boolean }) {
  const [ready, setReady] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [pos, setPos] = useState<{ right: number; bottom: number } | null>(null);
  const [activity, setActivity] = useState<Activity>('idle');
  const [say, setSay] = useState<string | undefined>();
  const [offset, setOffset] = useState(0); // wandering: px to the left of its spot
  const [facingLeft, setFacingLeft] = useState(false);
  const [dragging, setDragging] = useState(false);

  const lastInput = useRef(0);
  const busyUntil = useRef(0); // a reaction plays until then; idle stages wait
  const nextAmbient = useRef(0);
  const activityRef = useRef<Activity>('idle');
  const offsetRef = useRef(0);
  const reduced = useRef(false);
  const sayTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const act = useCallback((a: Activity, line?: string, ms = 0) => {
    activityRef.current = a;
    setActivity(a);
    clearTimeout(sayTimer.current);
    setSay(line);
    if (line) sayTimer.current = setTimeout(() => setSay(undefined), Math.max(2500, ms));
    if (ms) busyUntil.current = Date.now() + ms;
  }, []);

  // Settings from this browser, read after mounting so the server and browser render the same.
  useEffect(() => {
    const s = load();
    reduced.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    lastInput.current = Date.now();
    nextAmbient.current = Date.now() + 6000;
    const t = setTimeout(() => {
      setHidden(Boolean(s.hidden));
      if (typeof s.right === 'number' && typeof s.bottom === 'number') setPos({ right: s.right, bottom: s.bottom });
      setReady(true);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // Any input counts as the person being here; it wakes a sleeping or snacking pangolin.
  useEffect(() => {
    const onInput = () => {
      const was = activityRef.current;
      lastInput.current = Date.now();
      if (Date.now() < busyUntil.current) return;
      if (was === 'sleeping') act('startled', pick(LINES.startled), 2200);
      else if (was === 'bored' || was === 'eating') act('idle');
    };
    const opts = { passive: true } as const;
    window.addEventListener('pointerdown', onInput, opts);
    window.addEventListener('keydown', onInput, opts);
    window.addEventListener('wheel', onInput, opts);
    let lastMove = 0;
    const onMove = () => {
      // Moving the pointer is input too, checked at most twice a second.
      const now = Date.now();
      if (now - lastMove > 500) {
        lastMove = now;
        onInput();
      }
    };
    window.addEventListener('pointermove', onMove, opts);
    return () => {
      window.removeEventListener('pointerdown', onInput);
      window.removeEventListener('keydown', onInput);
      window.removeEventListener('wheel', onInput);
      window.removeEventListener('pointermove', onMove);
    };
  }, [act]);

  // Reactions from the rest of the app.
  useEffect(() => {
    const onReact = (e: Event) => {
      const r = (e as CustomEvent<MascotReaction>).detail;
      if (!r) return;
      offsetRef.current = 0;
      setOffset(0);
      act(r.mood, r.say ?? (r.mood === 'excited' ? pick(LINES.excited) : undefined), r.mood === 'sad' ? 3500 : 2600);
    };
    window.addEventListener(MASCOT_EVENT, onReact);
    return () => window.removeEventListener(MASCOT_EVENT, onReact);
  }, [act]);

  // The clock: idle stages, and something small to do every few seconds while the person works.
  useEffect(() => {
    const tick = setInterval(() => {
      if (document.hidden || dragging) return;
      const now = Date.now();
      if (now < busyUntil.current) return;
      const idle = (now - lastInput.current) / 1000;
      const cur = activityRef.current;
      if (idle > SLEEP_AFTER) {
        if (cur !== 'sleeping') act('sleeping');
        return;
      }
      if (idle > EAT_AFTER) {
        if (cur !== 'eating') act('eating', pick(LINES.eating));
        return;
      }
      if (idle > BORED_AFTER) {
        if (cur !== 'bored') act('bored', pick(LINES.bored));
        return;
      }
      if (['happy', 'excited', 'sad', 'startled', 'bored', 'eating', 'sleeping'].includes(cur)) act('idle');
      if (now < nextAmbient.current) return;
      nextAmbient.current = now + 7000 + Math.random() * 9000;
      const roll = Math.random();
      if (roll < 0.3 && !reduced.current) {
        // Wander: walk a little way along the bottom of the screen, or back to its spot.
        const max = Math.min(260, window.innerWidth / 3);
        const to = offsetRef.current > 20 ? 0 : 40 + Math.random() * max;
        setFacingLeft(to > offsetRef.current);
        offsetRef.current = to;
        setOffset(to);
        act('wander', undefined, 3600);
      } else if (roll < 0.6) {
        setFacingLeft(Math.random() < 0.5);
        act('look', Math.random() < 0.3 ? pick(LINES.look) : undefined, 2800);
      } else {
        setFacingLeft(false);
        act('idle');
      }
    }, 1000);
    return () => clearInterval(tick);
  }, [act, dragging]);

  // Drag it anywhere along the edges; a click without moving is a poke.
  const drag = useRef<{ x: number; y: number; right: number; bottom: number; moved: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const lastPos = useRef<{ right: number; bottom: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, right: window.innerWidth - r.right, bottom: window.innerHeight - r.bottom, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    if (!d.moved) {
      d.moved = true;
      setDragging(true);
      offsetRef.current = 0;
      setOffset(0);
      act('excited', 'Whoa!', 60000);
    }
    const right = Math.min(Math.max(4, d.right - dx), window.innerWidth - 100);
    const bottom = Math.min(Math.max(4, d.bottom - dy), window.innerHeight - 120);
    lastPos.current = { right, bottom };
    setPos(lastPos.current);
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.moved) {
      setDragging(false);
      busyUntil.current = 0;
      act('happy', 'Nice spot!', 1800);
      if (lastPos.current) save({ ...load(), ...lastPos.current });
    } else poke();
  };
  const poke = () => {
    offsetRef.current = 0;
    setOffset(0);
    if (activityRef.current === 'sleeping') act('startled', pick(LINES.startled), 2200);
    else act('excited', pick(LINES.excited), 2200);
  };

  const hide = () => {
    setHidden(true);
    save({ ...load(), hidden: true });
  };
  const show = () => {
    setHidden(false);
    save({ ...load(), hidden: false });
    lastInput.current = Date.now();
    act('excited', 'Missed me?', 2200);
  };

  if (!ready) return null;

  // On phones the CRM's tab bar sits at the bottom; stand above it.
  const base = pos ?? { right: 16, bottom: raised && window.innerWidth < 768 ? 84 : 16 };
  if (hidden) {
    return (
      <button
        type="button"
        onClick={show}
        className="max-md:[html[data-form-open]_&]:hidden fixed z-30 flex items-center overflow-hidden rounded-l-full border border-r-0 border-line bg-white py-1 pl-1 pr-2 shadow-md hover:pr-3 print:hidden"
        style={{ right: 0, bottom: base.bottom }}
        title="Bring the pangolin back"
        aria-label="Bring the pangolin back"
      >
        <Pangolin mood="sleeping" size={32} motion={null} effects={false} eager />
      </button>
    );
  }

  const look = LOOK[activity];
  return (
    <div
      ref={box}
      // Out of the way of a record form's Save bar on phones.
      className="group fixed z-30 touch-none select-none print:hidden max-md:[html[data-form-open]_&]:hidden"
      style={{ right: base.right, bottom: base.bottom, transform: `translateX(${-offset}px)`, transition: dragging ? 'none' : 'transform 3.4s linear' }}
    >
      {say && (
        <span className="mascot-pop absolute bottom-full right-2 mb-1 max-w-[12rem] whitespace-nowrap rounded-xl border border-line bg-white px-2.5 py-1 text-xs font-medium text-gray-800 shadow-sm" role="status">
          {say}
          <span className="absolute -bottom-1 right-6 h-2 w-2 rotate-45 border-b border-r border-line bg-white" aria-hidden />
        </span>
      )}
      <button
        type="button"
        onClick={hide}
        className="absolute -left-1 -top-1 z-10 grid h-5 w-5 place-items-center rounded-full border border-line bg-white text-gray-500 opacity-0 shadow-sm transition-opacity hover:text-gray-800 focus:opacity-100 group-hover:opacity-100"
        title="Tuck the pangolin away"
        aria-label="Tuck the pangolin away"
      >
        <X className="h-3 w-3" />
      </button>
      <div
        className={`cursor-grab active:cursor-grabbing ${facingLeft ? '-scale-x-100' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerEnter={() => {
          if (!dragging && ['idle', 'look', 'bored'].includes(activityRef.current)) act('happy', undefined, 1600);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            poke();
          }
        }}
        role="button"
        tabIndex={0}
        aria-label="Vinnora's pangolin. Press to say hi; drag to move it."
      >
        <Pangolin mood={look.mood} motion={CLIPS[activity] ? null : look.motion} effects={look.effects} src={CLIPS[activity]} size={96} eager className="max-sm:!h-[72px] max-sm:!w-[72px]" />
      </div>
    </div>
  );
}
