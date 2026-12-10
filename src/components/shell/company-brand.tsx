/**
 * The company's logo and name for the dark headers (apps page, profile). The logo set in Company
 * Details sits on a light chip so dark logos stay visible; until one is added, Vinnora's is shown.
 */
export function CompanyBrand({ name, logo }: { name: string; logo?: string | null }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      {logo ? (
        <span className="flex h-10 max-w-[10rem] shrink-0 items-center rounded-lg bg-white px-2 py-1">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logo} alt="" className="max-h-full max-w-full object-contain" />
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/brand/vinnora-logo-white.svg" alt="Vinnora" width={124} height={32} className="h-7 w-auto shrink-0" />
      )}
      <span className="h-6 w-px shrink-0 bg-white/20" aria-hidden />
      <span className="truncate text-sm font-semibold sm:text-base">{name}</span>
    </span>
  );
}
