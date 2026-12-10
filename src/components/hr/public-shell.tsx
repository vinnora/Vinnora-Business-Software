/** The card public People pages sit in. */
export function PublicCard({ org, title, subtitle, children, wide }: { org: string; title: string; subtitle?: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  return (
    <main className={`mx-auto ${wide ? 'max-w-3xl' : 'max-w-xl'} rounded-xl bg-white p-6 shadow-sm sm:p-8`}>
      <p className="text-sm text-gray-500">{org}</p>
      <h1 className="mt-1 text-2xl font-semibold">{title}</h1>
      {subtitle && <div className="mt-1 text-sm text-gray-600">{subtitle}</div>}
      <div className="mt-6">{children}</div>
    </main>
  );
}

export function Gone({ text = 'This link is no longer valid.' }: { text?: string }) {
  return <main className="mx-auto max-w-xl rounded-xl bg-white p-8 text-center text-gray-600 shadow-sm">{text}</main>;
}
