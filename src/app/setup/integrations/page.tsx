import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { and, desc, eq } from 'drizzle-orm';
import { ApiKeysPanel, WebhooksPanel } from '@/components/setup/integrations';
import { ServerServices } from '@/components/setup/server-services';
import { hasSystemPermission, requireDeveloperSetup } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { apiKeys, users, webhooks } from '@/lib/db/schema';
import { listObjects } from '@/lib/metadata/queries';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'API & Webhooks' };

export default function IntegrationsPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Integrations />
    </Suspense>
  );
}

async function Integrations() {
  const cu = await requireDeveloperSetup();
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');
  const db = await getDb();
  const [keys, hooks, objs] = await Promise.all([
    db
      .select({ id: apiKeys.id, name: apiKeys.name, prefix: apiKeys.prefix, lastUsedAt: apiKeys.lastUsedAt, revokedAt: apiKeys.revokedAt, createdAt: apiKeys.createdAt, user: users.name })
      .from(apiKeys)
      .innerJoin(users, eq(users.id, apiKeys.userId))
      .where(and(eq(apiKeys.orgId, cu.org.id)))
      .orderBy(desc(apiKeys.createdAt)),
    db.select().from(webhooks).where(eq(webhooks.orgId, cu.org.id)).orderBy(desc(webhooks.createdAt)),
    listObjects(cu.org.id),
  ]);
  const h = await headers();
  const host = h.get('x-forwarded-host') || h.get('host') || 'localhost:3000';
  const base = `${h.get('x-forwarded-proto') || (host.startsWith('localhost') ? 'http' : 'https')}://${host}/api/v1`;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">API &amp; Webhooks</h1>
        <p className="text-sm text-muted">Connect accounting software, online stores, helpdesks or automation tools such as Zapier and Make. Data flows in through the API and out through webhooks.</p>
      </div>
      <ServerServices />
      <ApiKeysPanel
        base={base}
        keys={keys.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, user: k.user, createdAt: k.createdAt.toISOString(), lastUsedAt: k.lastUsedAt?.toISOString() ?? null, revoked: Boolean(k.revokedAt) }))}
      />
      <section className="card space-y-2 p-5 text-sm">
        <h2 className="font-semibold">Connect AI assistants (MCP)</h2>
        <p className="text-muted">
          AI tools that support the Model Context Protocol, such as Claude, can read and update your records. Add a custom connector with this address and an API key from above as a
          bearer token. The assistant acts as the key’s user: it sees and changes only what that user can, and it can’t delete records.
        </p>
        <code className="block rounded-lg border border-line bg-gray-50 px-3 py-2 font-mono text-[13px]">{base.replace(/\/api\/v1$/, '/api/mcp')}</code>
      </section>
      <WebhooksPanel
        objects={objs.map((o) => ({ apiName: o.apiName, label: o.pluralLabel }))}
        hooks={hooks.map((w) => ({ id: w.id, name: w.name, url: w.url, objects: w.objects, events: w.events, isActive: w.isActive, lastStatus: w.lastStatus, lastDeliveredAt: w.lastDeliveredAt?.toISOString() ?? null }))}
      />
    </div>
  );
}
