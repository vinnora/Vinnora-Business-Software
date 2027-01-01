import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { InventorySettingsForm } from '@/components/setup/inventory-settings-form';
import { settingOutsideApp } from '@/components/setup/app-gate';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Inventory Settings' };

export default function InventorySettingsPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Inventory />
    </Suspense>
  );
}

/** Records that set up the warehouse, managed from their own lists in the Operations app. */
const SETUP_OBJECTS: [string, string, string][] = [
  ['Warehouse', 'Warehouses', 'Where stock is kept, with how each reserves stock for orders and picks.'],
  ['StorageLocation', 'Storage Locations', 'Racks, shelves, bins, aisles and cold rooms inside each warehouse, with a pick sequence and barcode.'],
  ['StorageCategory', 'Storage Categories', 'Kinds of storage with maximum units, weight and temperature.'],
  ['PutawayRule', 'Putaway Rules', 'Where incoming goods go, by product or category, skipping full locations.'],
  ['ReorderRule', 'Reordering Rules', 'Minimum and maximum per product and warehouse: buy, transfer or make more.'],
  ['VendorPrice', 'Vendor Prices', 'Vendor price lists with quantity breaks and lead times.'],
  ['BlanketOrder', 'Blanket Orders', 'Agreed prices and quantities with a vendor, called off by purchase orders.'],
  ['QualityPoint', 'Quality Control Points', 'Quality checks raised on receipts, dispatches, production and returns.'],
  ['DeliveryMethod', 'Delivery Methods', 'Carriers, shipping cost rules and the warehouse each ships from.'],
];

async function Inventory() {
  const cu = await requireSetupAccess();
  const elsewhere = await settingOutsideApp(cu, '/setup/inventory');
  if (elsewhere) return elsewhere;
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');
  const s = cu.org.settings?.inventory ?? {};
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Inventory</h1>
        <p className="text-sm text-muted">Warehouses and storage, replenishment, valuation and expiry. Products set their own tracking (lots or serial numbers), expiry, removal strategy and costing method.</p>
      </div>
      <section className="card">
        <h2 className="border-b border-line px-5 py-3 font-semibold">Warehouse set-up</h2>
        <ul className="divide-y divide-line">
          {SETUP_OBJECTS.map(([api, label, what]) => (
            <li key={api} className="flex flex-wrap items-baseline gap-x-3 px-5 py-2.5 text-sm">
              <Link href={`/app/operations/${api}`} className="font-medium text-el hover:underline">
                {label}
              </Link>
              <span className="text-muted">{what}</span>
            </li>
          ))}
        </ul>
      </section>
      <InventorySettingsForm initial={{ perpetual: s.perpetual === true, belowZero: s.belowZero ?? 'block', autoReplenish: s.autoReplenish !== false, expiryAlertDays: s.expiryAlertDays ?? 0 }} perpetualFrom={s.perpetualFrom} />
    </div>
  );
}
