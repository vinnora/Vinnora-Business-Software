'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { BookText, CalendarClock, PackageX, RefreshCw } from 'lucide-react';
import { ActiveSwitch } from '@/components/ui/status-toggle';
import { saveInventorySettings, type InventorySettingsInput } from '@/lib/crm/settings-actions';

export function InventorySettingsForm({ initial, perpetualFrom }: { initial: InventorySettingsInput; perpetualFrom?: string }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof InventorySettingsInput>(k: K, val: InventorySettingsInput[K]) => setV({ ...v, [k]: val });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await saveInventorySettings(v);
          setMsg(r.ok ? { ok: true, text: r.message ?? 'Saved' } : { ok: false, text: r.error });
          if (r.ok) router.refresh();
        });
      }}
    >
      <section className="card p-5">
        <div className="flex flex-wrap items-start gap-3">
          <BookText className="mt-0.5 h-5 w-5 text-el" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Perpetual stock valuation</h2>
            <p className="text-sm text-muted">
              Every stock movement posts a journal entry at its valuation cost: receipts move the purchase cost into Stock in Hand, deliveries into Cost of Goods Sold, scrap and count differences into Stock Adjustments & Write-offs, and landed costs into
              stock. Needs the chart of accounts (Settings → Finance). Movements before the day it is switched on are not posted.
              {perpetualFrom && v.perpetual ? ` On since ${perpetualFrom}.` : ''}
            </p>
          </div>
          <ActiveSwitch checked={v.perpetual} onChange={(x) => set('perpetual', x)} label="Perpetual stock valuation" />
        </div>
      </section>
      <section className="card p-5">
        <div className="flex flex-wrap items-start gap-3">
          <PackageX className="mt-0.5 h-5 w-5 text-el" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">When there is not enough stock</h2>
            <p className="text-sm text-muted">What happens when a delivery, transfer, scrap or production needs more than the warehouse holds.</p>
          </div>
          <label className="text-sm">
            <span className="sr-only">When there is not enough stock</span>
            <select className="field-input" value={v.belowZero} onChange={(e) => set('belowZero', e.target.value as InventorySettingsInput['belowZero'])}>
              <option value="block">Refuse it (recommended)</option>
              <option value="warn">Allow it, with a to-do to check</option>
              <option value="allow">Allow it</option>
            </select>
          </label>
        </div>
      </section>
      <section className="card p-5">
        <div className="flex flex-wrap items-start gap-3">
          <RefreshCw className="mt-0.5 h-5 w-5 text-el" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Automatic reordering</h2>
            <p className="text-sm text-muted">Once a day, reordering rules set to Automatic whose forecast is below the minimum raise a draft purchase order (one per vendor), a transfer or a work order. Manual rules only show on the replenishment report.</p>
          </div>
          <ActiveSwitch checked={v.autoReplenish} onChange={(x) => set('autoReplenish', x)} label="Automatic reordering" />
        </div>
      </section>
      <section className="card p-5">
        <div className="flex flex-wrap items-start gap-3">
          <CalendarClock className="mt-0.5 h-5 w-5 text-el" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Expiry alerts</h2>
            <p className="text-sm text-muted">Days before a lot expires that the warehouse manager gets a to-do, for products without their own alert days.</p>
          </div>
          <label className="text-sm">
            <span className="sr-only">Alert days</span>
            <input type="number" min={0} max={365} className="field-input w-24" value={v.expiryAlertDays || ''} onChange={(e) => set('expiryAlertDays', Number(e.target.value))} placeholder="Days" />
          </label>
        </div>
      </section>
      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </button>
        {msg && (
          <span role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
            {msg.text}
          </span>
        )}
      </div>
    </form>
  );
}
