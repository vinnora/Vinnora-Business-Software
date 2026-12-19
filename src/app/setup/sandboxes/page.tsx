import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { FlaskConical } from 'lucide-react';
import { SandboxManager } from '@/components/setup/sandbox-manager';
import { hasSystemPermission, requireDeveloperSetup } from '@/lib/auth/current';
import { listSandboxes, MAX_SANDBOXES, sandboxEmail } from '@/lib/sandbox/clone';
import { deploymentHistory, KIND_LABELS, type Kind } from '@/lib/sandbox/deploy';
import { formatDateTimeIN } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Sandboxes' };

export default function SandboxesPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Sandboxes />
    </Suspense>
  );
}

const when = (d: Date) => formatDateTimeIN(d);

async function Sandboxes() {
  const cu = await requireDeveloperSetup();
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');

  if (cu.org.parentOrgId) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-2xl font-semibold">Sandboxes</h1>
        <p className="card p-6 text-sm text-muted">
          You are in sandbox <strong className="font-mono text-amber-900">{cu.org.sandboxName}</strong>. Sandboxes are created and deleted from the live workspace. To send this sandbox&apos;s changes to live, use{' '}
          <Link href="/setup/deploy" className="font-medium text-el hover:underline">
            Deploy to Live
          </Link>
          .
        </p>
      </div>
    );
  }

  const [sandboxes, history] = await Promise.all([listSandboxes(cu.org.id), deploymentHistory(cu.org.id)]);
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-900">
          <FlaskConical className="h-5 w-5" />
        </span>
        <div>
          <h1 className="text-2xl font-semibold">Sandboxes</h1>
          <p className="text-sm text-muted">
            A sandbox is a private copy of your setup (objects, fields, page layouts, alerts, automations, duplicate rules, navigation and permissions) filled with sample records, never your real customers. Try changes there, then deploy the ones you want to the live workspace.
          </p>
        </div>
      </div>

      <SandboxManager
        sandboxes={sandboxes.map((s) => ({ id: s.id, name: s.name ?? '', createdAt: when(s.createdAt), email: sandboxEmail(cu.user.email, s.name ?? '') }))}
        max={MAX_SANDBOXES}
      />

      <section className="card">
        <div className="border-b border-line px-5 py-3">
          <h2 className="font-semibold">Deployment history</h2>
          <p className="text-xs text-muted">Changes deployed from sandboxes to this workspace.</p>
        </div>
        {history.length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-muted">Nothing deployed yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {history.map((d) => {
              const failed = d.items.filter((i) => i.result === 'failed').length;
              return (
                <li key={d.id} className="px-5 py-3">
                  <details>
                    <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium">{when(d.createdAt)}</span>
                      <span className="text-muted">
                        from <span className="font-mono text-amber-900">{d.sandboxName}</span> by {d.deployedByName}
                      </span>
                      <span className="ml-auto text-xs text-muted">
                        {d.items.length - failed} deployed{failed ? ` · ${failed} failed` : ''}
                      </span>
                    </summary>
                    <ul className="mt-2 space-y-1 pl-4 text-xs">
                      {d.items.map((i) => (
                        <li key={`${i.kind}:${i.key}`} className={i.result === 'failed' ? 'text-red-700' : 'text-gray-700'}>
                          {KIND_LABELS[i.kind as Kind] ?? i.kind}: {i.label} · {i.result === 'created' ? 'added' : i.result === 'updated' ? 'replaced' : `failed (${i.error})`}
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
