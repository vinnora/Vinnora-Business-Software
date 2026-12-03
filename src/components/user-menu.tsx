import Link from 'next/link';

/** Avatar that opens the profile page (personal details, company, app manager, sign out). */
export function UserMenu({ name, email, dark = true }: { name: string; email: string; dark?: boolean }) {
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <Link
      href="/profile"
      title={`${name} · ${email}`}
      aria-label="Your profile"
      className={`grid h-9 w-9 place-items-center rounded-full text-sm font-semibold ${dark ? 'bg-white/15 text-white hover:bg-white/25' : 'bg-el text-white'}`}
    >
      {initials}
    </Link>
  );
}
