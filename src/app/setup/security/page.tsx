import Link from 'next/link';
import { headers } from 'next/headers';
import { Suspense } from 'react';
import { KeyRound, Network, Share2, ShieldCheck, Users } from 'lucide-react';
import { SecurityPolicyForm } from '@/components/setup/security-forms';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { clientIp } from '@/lib/auth/sharing';
import { can, securityLists } from '@/lib/security/queries';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Security Policy' };

export default function SecurityPage() {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Security />
    </Suspense>
  );
}

/**
 * Security overview: the layers from broadest to narrowest, each linking to its page, and the
 * workspace-wide policy (passwords, sessions, sign-in addresses) edited here.
 */
async function Security() {
  const cu = await requireDeveloperSetup();
  const { users, profiles, roles, rules } = await securityLists(cu.org.id);
  const layers = [
    { href: '/setup/users', icon: Users, title: 'Users', text: `${users.filter((u) => u.isActive).length} active. Each user has a profile, a role and a manager.` },
    { href: '/setup/profiles', icon: KeyRound, title: 'Profiles', text: `${profiles.length} profiles. Overall permissions, apps, object access and field access.` },
    { href: '/setup/roles', icon: Network, title: 'Roles', text: `${roles.length} roles. Managers reach the records of the roles below them.` },
    { href: '/setup/sharing', icon: Share2, title: 'Sharing', text: `Organisation-wide defaults per object and ${rules.length} sharing rule${rules.length === 1 ? '' : 's'}. Single records are shared from the record.` },
  ];
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-el text-white">
          <ShieldCheck className="h-5 w-5" />
        </span>
        <div>
          <h1 className="text-2xl font-semibold">Security</h1>
          <p className="text-sm text-muted">Who can sign in, what they may do, and whose records they reach.</p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {layers.map((l) => (
          <Link key={l.href} href={l.href} className="card flex gap-3 p-4 transition hover:border-[var(--el-primary)] hover:bg-el-tint">
            <l.icon className="mt-0.5 h-5 w-5 shrink-0 text-el" />
            <span>
              <span className="block font-semibold">{l.title}</span>
              <span className="block text-sm text-muted">{l.text}</span>
            </span>
          </Link>
        ))}
      </div>
      <p className="text-xs text-muted">
        Per object, the same settings are also under Object Manager → the object → Access. Per field, field access is there too.
      </p>
      <h2 className="pt-2 text-lg font-semibold">Workspace policy</h2>
      <SecurityPolicyForm initial={cu.org.settings?.security ?? {}} canEdit={can(cu, 'customizeApplication')} currentIp={clientIp(await headers())} />
    </div>
  );
}
