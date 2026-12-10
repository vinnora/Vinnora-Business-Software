import Link from 'next/link';

/** Sign-up and pricing: a light, wide frame so the plan calculator fits beside the form. */
export default function OnboardingLayout({ children }: LayoutProps<'/'>) {
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link href="/pricing" className="flex shrink-0 items-center" aria-label="Vinnora: apps and pricing">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/vinnora-logo.svg" alt="Vinnora" width={124} height={32} className="h-7 w-auto sm:h-8" />
          </Link>
          <nav className="flex items-center gap-3 whitespace-nowrap text-sm sm:gap-5">
            <Link href="/pricing" className="hidden text-gray-700 hover:text-gray-900 sm:inline">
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
      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">{children}</main>
    </div>
  );
}
