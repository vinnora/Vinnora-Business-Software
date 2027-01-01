'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ShieldCheck } from 'lucide-react';
import { RecoveryCodes, SetupKey } from '@/components/auth/recovery-codes';
import { makeRecoveryCodes, signOutDevice, signOutOthers, startTwoStep, turnOffTwoStep, turnOnTwoStep, type SecurityResult, type SetupStart } from '@/lib/auth/security-actions';

function useAct() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<SecurityResult | null>(null);
  const run = (fn: () => Promise<SecurityResult>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setResult(r);
      if (r.ok) after?.();
      router.refresh();
    });
  const text = result && (result.ok ? result.message : result.error);
  const status = text && (
    <span role={result.ok ? 'status' : 'alert'} className={`text-sm ${result.ok ? 'text-emerald-700' : 'text-red-700'}`}>
      {text}
    </span>
  );
  return { pending, start, run, status, codes: result?.ok ? result.codes : undefined, clear: () => setResult(null), fail: (error: string) => setResult({ ok: false, error }) };
}

function CodeInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium">{label}</span>
      <input className="field-input w-48 font-mono tracking-widest" value={value} onChange={(e) => onChange(e.target.value)} autoComplete="one-time-code" maxLength={20} />
    </label>
  );
}

export function TwoStepForm({ on, required }: { on: { recoveryLeft: number; since: string } | null; required: boolean }) {
  const [setup, setSetup] = useState<Extract<SetupStart, { ok: true }> | null>(null);
  const [asking, setAsking] = useState<'codes' | 'off' | null>(null);
  const [code, setCode] = useState('');
  const a = useAct();
  const reset = () => {
    setCode('');
    setSetup(null);
    setAsking(null);
  };
  const begin = () =>
    a.start(async () => {
      const r = await startTwoStep();
      if (!r.ok) return a.fail(r.error);
      a.clear();
      setSetup(r);
    });
  return (
    <section className="card space-y-4 p-5">
      <div>
        <h2 className="flex items-center gap-2 font-semibold">
          <ShieldCheck className="h-4 w-4" aria-hidden /> Two-step sign-in
        </h2>
        <p className="mt-1 text-sm text-muted">
          {on ? `On since ${on.since}. Signing in takes your password and a code from your authenticator app.` : 'Off. Turn it on so that someone who learns your password still can’t sign in.'}
          {on && required ? ' Administrators can’t turn it off.' : ''}
        </p>
      </div>
      {a.codes && <RecoveryCodes codes={a.codes} />}
      {on && !a.codes && (
        <p className={`text-sm ${on.recoveryLeft < 3 ? 'font-medium text-red-700' : ''}`}>
          {on.recoveryLeft} recovery code{on.recoveryLeft === 1 ? '' : 's'} left.{on.recoveryLeft < 3 ? ' Make new ones, so that losing your phone doesn’t lock you out.' : ''}
        </p>
      )}

      {!on && !setup && (
        <button type="button" className="btn-primary" disabled={a.pending} onClick={begin}>
          Turn on
        </button>
      )}
      {!on && setup && (
        <>
          <SetupKey qr={setup.qr} secret={setup.secret} />
          <CodeInput label="6-digit code" value={code} onChange={setCode} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary" disabled={a.pending || !code.trim()} onClick={() => a.run(() => turnOnTwoStep(setup.token, code), reset)}>
              {a.pending ? 'Checking…' : 'Turn on'}
            </button>
            <button type="button" className="btn-ghost" onClick={() => (a.clear(), reset())}>
              Cancel
            </button>
          </div>
        </>
      )}

      {on && !asking && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" onClick={() => (a.clear(), setAsking('codes'))}>
            Make new recovery codes
          </button>
          {!required && (
            <button type="button" className="btn-ghost" onClick={() => (a.clear(), setAsking('off'))}>
              Turn off
            </button>
          )}
        </div>
      )}
      {on && asking && (
        <>
          <CodeInput label="Code from your authenticator app" value={code} onChange={setCode} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={asking === 'off' ? 'btn-danger' : 'btn-primary'} disabled={a.pending || !code.trim()} onClick={() => a.run(() => (asking === 'off' ? turnOffTwoStep(code) : makeRecoveryCodes(code)), reset)}>
              {asking === 'off' ? 'Turn off' : 'Make new codes'}
            </button>
            <button type="button" className="btn-ghost" onClick={() => (a.clear(), reset())}>
              Cancel
            </button>
          </div>
        </>
      )}
      {a.status && <p>{a.status}</p>}
    </section>
  );
}

export interface DeviceRow {
  id: string;
  name: string;
  detail: string;
  here: boolean;
}

export function DevicesForm({ devices }: { devices: DeviceRow[] }) {
  const a = useAct();
  return (
    <section className="card space-y-4 p-5">
      <div>
        <h2 className="font-semibold">Your devices</h2>
        <p className="mt-1 text-sm text-muted">Where you are signed in. If you don’t know one, sign it out and change your password.</p>
      </div>
      <ul className="divide-y divide-line">
        {devices.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">
                {d.name}
                {d.here && <span className="ml-2 rounded bg-emerald-50 px-1.5 py-0.5 text-xs font-normal text-emerald-800">This device</span>}
              </div>
              <div className="text-xs text-muted">{d.detail}</div>
            </div>
            {!d.here && (
              <button type="button" className="btn-secondary" disabled={a.pending} onClick={() => a.run(() => signOutDevice(d.id))} aria-label={`Sign out ${d.name}`}>
                Sign out
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        {devices.length > 1 && (
          <button type="button" className="btn-secondary" disabled={a.pending} onClick={() => a.run(() => signOutOthers())}>
            Sign out all other devices
          </button>
        )}
        {a.status}
      </div>
    </section>
  );
}
