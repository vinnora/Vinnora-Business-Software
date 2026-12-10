/**
 * Vinnora's pangolin in a mood: one still per mood (about 12 KB each) brought to life with CSS, so a
 * page pays for one small image and no video. The motion and the little effects around it (hearts,
 * a rain cloud, sparkles, "?", "zzz") are drawn here; the character itself is never edited.
 * Animations stop for people who ask their device for reduced motion (see globals.css).
 * Shareable GIFs of the same moods are in /public/mascot/gif.
 */
export type PangolinMood = 'happy' | 'sad' | 'excited' | 'curious' | 'sleeping' | 'eating';

const MOTION: Record<PangolinMood, string> = {
  happy: 'pg-sway',
  sad: 'pg-droop',
  excited: 'pg-hop',
  curious: 'pg-walk',
  sleeping: 'pg-breathe',
  eating: 'pg-munch',
};

const ALT: Record<PangolinMood, string> = {
  happy: 'A happy pangolin',
  sad: 'A sad pangolin',
  excited: 'An excited pangolin jumping',
  curious: 'A curious pangolin sniffing around',
  sleeping: 'A pangolin fast asleep',
  eating: 'A pangolin snacking on bugs from a log',
};

const Heart = ({ className }: { className: string }) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden>
    <path fill="#f43f5e" d="M0 4C0-2 8-2 8 4C8-2 16-2 16 4C16 10 8 14 8 16C8 14 0 10 0 4Z" />
  </svg>
);
const Star = ({ className }: { className: string }) => (
  <svg viewBox="-10 -10 20 20" className={className} aria-hidden>
    <polygon fill="#fbbf24" points="0,-10 2.7,-2.7 10,0 2.7,2.7 0,10 -2.7,2.7 -10,0 -2.7,-2.7" />
  </svg>
);

/** The effects around each mood, placed in percentages so they scale with the size. */
function Effects({ mood }: { mood: PangolinMood }) {
  switch (mood) {
    case 'happy':
      return (
        <>
          <Heart className="pg-rise absolute left-[72%] top-[30%] w-[10%]" />
          <Heart className="pg-rise pg-delay-2 absolute left-[80%] top-[20%] w-[7%]" />
          <Heart className="pg-rise pg-delay-1 absolute left-[12%] top-[26%] w-[6%]" />
        </>
      );
    case 'sad':
      return (
        <span className="absolute left-[62%] top-[6%] w-[26%]" aria-hidden>
          <svg viewBox="0 0 52 30" className="pg-drift w-full">
            <g fill="#94a3b8">
              <ellipse cx="26" cy="12" rx="17" ry="10" />
              <ellipse cx="15" cy="16" rx="10" ry="7" />
              <ellipse cx="37" cy="16" rx="10" ry="7" />
              <ellipse cx="26" cy="18" rx="16" ry="6" />
            </g>
          </svg>
          {[18, 42, 66].map((x, i) => (
            <svg key={x} viewBox="0 0 6 8" className={`pg-fall absolute top-[70%] w-[12%] pg-delay-${i}`} style={{ left: `${x}%` }}>
              <path fill="#60a5fa" d="M3 0C5 4 6 5 3 8C0 5 1 4 3 0Z" />
            </svg>
          ))}
        </span>
      );
    case 'excited':
      return (
        <>
          <Star className="pg-twinkle absolute left-[10%] top-[14%] w-[9%]" />
          <Star className="pg-twinkle pg-delay-1 absolute left-[82%] top-[12%] w-[8%]" />
          <Star className="pg-twinkle pg-delay-2 absolute left-[6%] top-[56%] w-[7%]" />
          <Star className="pg-twinkle pg-delay-3 absolute left-[86%] top-[54%] w-[9%]" />
        </>
      );
    case 'curious':
      return (
        <>
          <span className="pg-bob absolute left-[76%] top-[12%] grid h-[13%] w-[13%] place-items-center rounded-full leading-none border-2 border-orange-500 bg-white text-[0.6em] font-bold text-slate-800" aria-hidden>
            ?
          </span>
          <span className="pg-puff absolute left-[14%] top-[80%] aspect-square w-[6%] rounded-full bg-slate-300" aria-hidden />
          <span className="pg-puff pg-delay-2 absolute left-[20%] top-[82%] aspect-square w-[5%] rounded-full bg-slate-300" aria-hidden />
        </>
      );
    case 'sleeping':
      return (
        <span className="absolute left-[62%] top-[10%] h-[30%] w-[30%] font-bold text-slate-600" aria-hidden>
          {['z', 'z', 'Z'].map((z, i) => (
            <span key={i} className="pg-z absolute bottom-0 left-0 text-[0.7em]" style={{ animationDelay: `${i * 0.8}s` }}>
              {z}
            </span>
          ))}
        </span>
      );
    case 'eating':
      return null; // the bugs are part of the picture; it just munches.
  }
}

/**
 * motion replaces the mood's own movement (null: none); effects: false hides the hearts, cloud and so on;
 * src plays a different picture of the same mood (an animated clip) in place of the still.
 */
export function Pangolin({
  mood,
  size = 120,
  className = '',
  label,
  motion,
  effects = true,
  eager = false,
  src,
}: {
  mood: PangolinMood;
  size?: number;
  className?: string;
  label?: string;
  motion?: string | null;
  effects?: boolean;
  eager?: boolean;
  src?: string;
}) {
  return (
    <span className={`relative inline-block shrink-0 select-none ${className}`} style={{ width: size, height: size, fontSize: size / 5 }} role="img" aria-label={label ?? ALT[mood]}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src ?? `/mascot/moods/pangolin-${mood}.webp`} alt="" width={200} height={200} loading={eager ? 'eager' : 'lazy'} draggable={false} className={`h-full w-full object-contain ${motion === undefined ? MOTION[mood] : (motion ?? '')}`} />
      {effects && <Effects mood={mood} />}
    </span>
  );
}
