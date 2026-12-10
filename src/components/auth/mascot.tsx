'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Vinnora's pangolin. The three official poses from vinnora.com are used exactly as drawn: the
 * character is never redrawn or recoloured. Its "expressions" come from switching between the
 * poses, a little motion, a speech bubble and the words on its sign.
 */
export type MascotMood = 'hello' | 'email' | 'peek' | 'working' | 'oops' | 'yay';

const POSES = {
  presenting: '/mascot/pangolin-presenting.webp',
  celebrating: '/mascot/pangolin-celebrating.webp',
  sign: '/mascot/pangolin-holding-sign.webp',
} as const;
type Pose = keyof typeof POSES;

const MOODS: Record<MascotMood, { pose: Pose; say?: string; sign?: string; motion: string }> = {
  hello: { pose: 'presenting', say: 'Hi there! 👋', motion: 'mascot-wave' },
  email: { pose: 'presenting', say: 'Email first, please!', motion: 'mascot-float' },
  peek: { pose: 'sign', sign: "I won't peek!", motion: 'mascot-float' },
  working: { pose: 'celebrating', say: 'Opening your workspace…', motion: 'mascot-hop' },
  oops: { pose: 'sign', sign: 'Oops! Try again', motion: 'mascot-shake' },
  yay: { pose: 'celebrating', say: 'Yay! Welcome back!', motion: 'mascot-hop' },
};

export function Mascot({ mood, className = '' }: { mood: MascotMood; className?: string }) {
  // A tap makes it celebrate for a moment; then it goes back to what the form says.
  const [cheer, setCheer] = useState(false);
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const box = useRef<HTMLDivElement>(null);
  const shown = MOODS[cheer ? 'yay' : mood];

  useEffect(() => {
    if (!cheer) return;
    const t = setTimeout(() => setCheer(false), 1600);
    return () => clearTimeout(t);
  }, [cheer]);

  // It leans a little towards the pointer, anywhere on the page.
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = box.current?.getBoundingClientRect();
        if (!r) return;
        const dx = (e.clientX - (r.left + r.width / 2)) / window.innerWidth;
        const dy = (e.clientY - (r.top + r.height / 2)) / window.innerHeight;
        setTilt({ x: Math.max(-1, Math.min(1, dx * 2)), y: Math.max(-1, Math.min(1, dy * 2)) });
      });
    };
    window.addEventListener('pointermove', onMove);
    return () => {
      window.removeEventListener('pointermove', onMove);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={box} className={`select-none ${className}`}>
      <div className="relative h-full w-full">
        {/* Speech bubble */}
        <div aria-live="polite" className="pointer-events-none absolute -left-2 top-1 z-10 -translate-x-full">
          {shown.say && (
            <span key={shown.say} className="mascot-pop relative block whitespace-nowrap rounded-2xl border border-orange-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 shadow-sm">
              {shown.say}
              <span className="absolute -right-1.5 top-3 h-3 w-3 rotate-45 border-r border-t border-orange-200 bg-white" />
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setCheer(true)}
          aria-label="Vinnora's pangolin mascot. Tap to say hello."
          className="block h-full w-full cursor-pointer rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
          style={{ transform: `perspective(600px) rotateY(${tilt.x * 10}deg) rotateX(${-tilt.y * 6}deg) translateX(${tilt.x * 4}px)`, transition: 'transform 300ms ease-out' }}
        >
          <span key={`${shown.pose}-${shown.motion}`} className={`relative block h-full w-full ${shown.motion}`}>
            {(Object.keys(POSES) as Pose[]).map((p) => (
              // All three poses stay loaded, so switching never flickers.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={p}
                src={POSES[p]}
                alt=""
                width={420}
                height={420}
                draggable={false}
                className={`absolute inset-0 h-full w-full object-contain drop-shadow-[0_10px_12px_rgba(15,23,42,0.18)] transition-opacity duration-300 ${p === shown.pose ? 'opacity-100' : 'opacity-0'}`}
              />
            ))}
            {/* The words on the sign it holds (the sign is blank in the artwork). */}
            {shown.pose === 'sign' && shown.sign && (
              <span className="absolute left-[24%] top-[46%] flex h-[24%] w-[51%] items-center justify-center text-center text-[11px] font-bold leading-tight text-slate-800">{shown.sign}</span>
            )}
          </span>
        </button>
      </div>
    </div>
  );
}
