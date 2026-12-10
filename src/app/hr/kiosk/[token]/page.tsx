import { connection } from 'next/server';
import { Suspense } from 'react';
import { orgForToken } from '@/lib/hr/public';
import { KioskPad } from '@/components/hr/public-forms';
import { Gone } from '@/components/hr/public-shell';

export const metadata = { title: 'Attendance' };

/** The attendance kiosk for a tablet at the entrance: employee ID or badge, then PIN, to check in or out. */
export default function KioskPage(props: PageProps<'/hr/kiosk/[token]'>) {
  return (
    <Suspense fallback={null}>
      <Kiosk {...props} />
    </Suspense>
  );
}

async function Kiosk({ params }: PageProps<'/hr/kiosk/[token]'>) {
  await connection();
  const { token } = await params;
  const cu = await orgForToken('kiosk', token);
  if (!cu) return <Gone text="This kiosk is switched off." />;
  return (
    <main className="mx-auto max-w-md rounded-xl bg-white p-6 shadow-sm">
      <KioskPad token={token} orgName={cu.org.name} />
    </main>
  );
}
