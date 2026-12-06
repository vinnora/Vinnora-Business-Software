import Link from 'next/link';

/** Sign-up and pricing: a light, wide frame so the plan calculator fits beside the form. */
export default function OnboardingLayout({ children }: LayoutProps<'/'>) {
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6">
          <Link href="/pricing" className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-slate-900 font-bold text-white">V</span>
            <span className="text-lg font-semibold tracking-tight">Vinnora</span>
          </Link>
          <nav className="flex items-center gap-5 text-sm">
            <Link href="/pricing" className="text-gray-700 hover:text-gray-900">
              Pricing
            </Link>
            <Link href="/login" className="text-gray-700 hover:text-gray-900">
              Sign in
            </Link>
            <Link href="/signup" className="rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800">
              Start free setup
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-10">{children}</main>
    </div>
  );
}
