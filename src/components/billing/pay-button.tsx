'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { activateWithoutPayment, confirmCheckout, continueOnStarter, startCheckout } from '@/lib/billing/actions';

type Sel = { plan: string; apps: string[]; months: number; users: number };

interface RazorpayResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}
interface RazorpayInstance {
  open(): void;
  on(event: 'payment.failed', cb: (r: { error?: { description?: string } }) => void): void;
}
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load the payment window. Check your connection and try again.'));
    document.body.appendChild(s);
  });
}

/** Opens Razorpay Checkout for the selection and switches the plan once the payment is verified. */
export function PayButton({ selection, label, color }: { selection: Sel; label: string; color: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [devActivate, setDevActivate] = useState(false);

  const done = () => router.push('/profile/plan?paid=1');

  const pay = () =>
    start(async () => {
      setError(null);
      const r = await startCheckout(selection);
      if (!r.ok) {
        setError(r.error);
        setDevActivate(Boolean(r.devActivate));
        return;
      }
      try {
        await loadCheckout();
      } catch (e) {
        setError((e as Error).message);
        return;
      }
      await new Promise<void>((resolve) => {
        const rz = new window.Razorpay!({
          key: r.keyId,
          order_id: r.orderId,
          amount: r.amount,
          currency: 'INR',
          name: 'Vinnora',
          description: r.description,
          prefill: r.prefill,
          notes: { company: r.company },
          theme: { color },
          handler: async (resp: RazorpayResponse) => {
            const c = await confirmCheckout({ orderId: resp.razorpay_order_id, paymentId: resp.razorpay_payment_id, signature: resp.razorpay_signature });
            if (c.ok) done();
            else setError(c.error);
            resolve();
          },
          modal: { ondismiss: () => resolve() },
        });
        rz.on('payment.failed', (f) => setError(f.error?.description ?? 'The payment failed. No money was taken; try again or use another method.'));
        rz.open();
      });
    });

  const activate = () =>
    start(async () => {
      const r = await activateWithoutPayment(selection);
      if (r.ok) done();
      else setError(r.error);
    });

  return (
    <div className="space-y-2">
      <button type="button" onClick={pay} disabled={busy} className="btn-primary w-full justify-center" style={{ background: color }}>
        {busy ? 'Please wait…' : label}
      </button>
      {error && (
        <p className="text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      {devActivate && (
        <button type="button" onClick={activate} disabled={busy} className="btn-secondary w-full justify-center">
          Activate without paying (development only)
        </button>
      )}
    </div>
  );
}

/** For a locked workspace: carry on with the free plan instead of paying. */
export function StarterButton() {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          start(async () => {
            const r = await continueOnStarter();
            if (r.ok) router.push('/');
            else setError(r.error);
          })
        }
        className="text-sm font-medium text-gray-700 underline-offset-2 hover:underline"
      >
        Continue on the free plan instead (one app, 2 users)
      </button>
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
