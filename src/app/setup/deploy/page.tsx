import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { Rocket } from 'lucide-react';
import { DeployForm } from '@/components/setup/deploy-form';
import { hasSystemPermission, requireDeveloperSetup } from '@/lib/auth/current';
import { compareWithLive, KIND_LABELS } from '@/lib/sandbox/deploy';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Deploy to Live' };

export default function DeployPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Deploy />
    </Suspense>
  );
}

/** In a sandbox: what differs from the live workspace, to deploy. */
async function Deploy() {
  const cu = await requireDeveloperSetup();
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');

  if (!cu.org.parentOrgId) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-2xl font-semibold">Deploy to Live</h1>
        <p className="card p-6 text-sm text-muted">
          This is the live workspace. Make changes in a sandbox, then deploy them from there. See your sandboxes and past deployments on the{' '}
          <Link href="/setup/sandboxes" className="font-medium text-el hover:underline">
            Sandboxes
          </Link>{' '}
          page.
        </p>
      </div>
    );
  }

  const changes = await compareWithLive(cu.org);
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-el text-white">
          <Rocket className="h-5 w-5" />
        </span>
        <div>
          <h1 className="text-2xl font-semibold">Deploy to Live</h1>
          <p className="text-sm text-muted">
            Setup in sandbox <strong className="font-mono text-amber-900">{cu.org.sandboxName}</strong> that is new or different from the live workspace. Choose what to deploy.
          </p>
        </div>
      </div>
      <DeployForm changes={changes.map((c) => ({ id: `${c.kind}:${c.key}`, kindLabel: KIND_LABELS[c.kind], label: c.label, status: c.status, note: c.note }))} />
    </div>
  );
}
