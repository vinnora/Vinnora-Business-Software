import type { Metadata } from 'next';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Pages candidates, colleagues and new joiners open from a link, without signing in. */
export default function PublicPeopleLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-gray-50 px-4 py-8 text-gray-900">{children}</div>;
}
