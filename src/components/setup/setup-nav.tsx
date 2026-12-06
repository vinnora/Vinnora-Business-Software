'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Search } from 'lucide-react';

/** Settings menu. Items are added here as each area is built. */
const GROUPS: { title: string; items: { label: string; href: string; keywords?: string }[] }[] = [
  {
    title: 'Overview',
    items: [
      { label: 'Settings Home', href: '/setup' },
      { label: 'Sample Data', href: '/setup/sample-data', keywords: 'demo test sample dummy example records load remove try' },
    ],
  },
  {
    title: 'App',
    items: [{ label: 'Navigation', href: '/setup/navigation', keywords: 'tabs navigation bar menu show hide order app name' }],
  },
  {
    title: 'Objects and Fields',
    items: [
      { label: 'Object Manager', href: '/setup/objects', keywords: 'fields relationships alerts alert rules validation rules error success message toast dropdown picklist custom object new create automations automation workflow email whatsapp follow-up assign' },
    ],
  },
  {
    title: 'Data',
    items: [{ label: 'Import / Export', href: '/setup/import-export', keywords: 'import export csv excel xlsx spreadsheet upload download field mapping bulk update tally' }],
  },
  {
    title: 'Sales',
    items: [
      { label: 'What You Sell', href: '/setup/business-type', keywords: 'business type goods services products agency trader manufacturer deal stages units hsn sac pipeline' },
      { label: 'Leads', href: '/setup/leads', keywords: 'lead scoring score rating hot warm cold routing round robin assignment assign owner enquiry' },
      { label: 'Web Enquiry Form', href: '/setup/web-form', keywords: 'web to lead website form embed capture enquiry contact us' },
      { label: 'Quotation Terms', href: '/setup/quote-terms', keywords: 'terms conditions t&c quotation quote validity jurisdiction payment terms delivery freight ex-works for advance' },
    ],
  },
  {
    title: 'Integrations',
    items: [{ label: 'API & Webhooks', href: '/setup/integrations', keywords: 'api key rest webhook tally zoho shopify zapier make integration connect' }],
  },
];

export function SetupNav() {
  const pathname = usePathname();
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  return (
    <nav className="p-3" aria-label="Settings">
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Quick Find" className="field-input !py-1.5 pl-8" aria-label="Quick Find" />
      </div>
      {GROUPS.map((g) => {
        const items = g.items.filter((i) => !query || `${i.label} ${i.keywords || ''} ${g.title}`.toLowerCase().includes(query));
        if (!items.length) return null;
        return (
          <div key={g.title} className="mb-4">
            <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{g.title}</div>
            <ul>
              {items.map((i) => {
                const active = i.href === '/setup' ? pathname === '/setup' : pathname === i.href || (i.href === '/setup/objects' && pathname.startsWith('/setup/objects/'));
                return (
                  <li key={i.href}>
                    <Link href={i.href} className={`block rounded-md px-2 py-1.5 text-sm ${active ? 'bg-el-tint font-medium text-el-dark' : 'text-gray-700 hover:bg-gray-50'}`}>
                      {i.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}
