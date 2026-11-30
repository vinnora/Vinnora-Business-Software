import { LogOut } from 'lucide-react';
import { logout } from '@/lib/auth/actions';

/** Avatar with name/email and a sign-out button (uses <details>, no client JS). */
export function UserMenu({ name, email, dark = true }: { name: string; email: string; dark?: boolean }) {
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <details className="relative">
      <summary
        className={`grid h-9 w-9 cursor-pointer list-none place-items-center rounded-full text-sm font-semibold ${dark ? 'bg-white/15 text-white hover:bg-white/25' : 'bg-el text-white'}`}
        aria-label="Your account"
      >
        {initials}
      </summary>
      <div className="absolute right-0 z-50 mt-2 w-60 rounded-lg border border-line bg-white p-2 text-ink shadow-lg">
        <div className="px-2 py-1.5">
          <div className="text-sm font-medium">{name}</div>
          <div className="truncate text-xs text-muted">{email}</div>
        </div>
        <form action={logout}>
          <button className="mt-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-ink hover:bg-gray-100">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </form>
      </div>
    </details>
  );
}
