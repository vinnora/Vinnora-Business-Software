'use client';

import { useActionState, useRef } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { submitWebForm } from '@/lib/crm/web-form-actions';

export interface WebField {
  apiName: string;
  label: string;
  type: string;
  required: boolean;
  options?: string[];
}

const INPUT_TYPES: Record<string, string> = { email: 'email', phone: 'tel', url: 'url', number: 'number', currency: 'number' };

export function WebEnquiryForm({ token, orgName, title, intro, fields }: { token: string; orgName: string; title: string; intro?: string; fields: WebField[] }) {
  const [state, action, pending] = useActionState(submitWebForm.bind(null, token), undefined);
  // When the visitor started filling in the form, for the spam check (bots submit without focusing).
  const started = useRef<HTMLInputElement>(null);

  if (state?.done) {
    return (
      <div className="rounded-2xl border border-line bg-white p-8 text-center shadow-sm">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
        <p className="mt-3 text-lg font-semibold">{state.done}</p>
        <p className="mt-1 text-sm text-muted">{orgName}</p>
      </div>
    );
  }

  return (
    <form
      action={action}
      onFocusCapture={() => {
        if (started.current && !started.current.value) started.current.value = String(Date.now());
      }}
      className="space-y-4 rounded-2xl border border-line bg-white p-6 shadow-sm sm:p-8">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        {intro && <p className="mt-1 whitespace-pre-line text-sm text-muted">{intro}</p>}
      </div>
      {state?.error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.error}
        </p>
      )}
      <input ref={started} type="hidden" name="_t" defaultValue="" />
      {/* Left empty by people; bots fill it in. */}
      <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Website
          <input type="text" name="website_url" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      {fields.map((f) => {
        const err = state?.fieldErrors?.[f.apiName];
        const def = state?.values?.[f.apiName] ?? '';
        const common = { name: f.apiName, id: `wf-${f.apiName}`, required: f.required, 'aria-invalid': Boolean(err) || undefined, className: `field-input ${err ? '!border-red-400' : ''}` };
        if (f.type === 'checkbox') {
          return (
            <label key={f.apiName} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name={f.apiName} value="true" defaultChecked={def === 'true'} className="h-4 w-4" /> {f.label}
            </label>
          );
        }
        return (
          <div key={f.apiName}>
            <label htmlFor={common.id} className="mb-1 block text-sm font-medium">
              {f.label}
              {f.required && <span className="text-red-600"> *</span>}
            </label>
            {f.type === 'picklist' ? (
              <select {...common} defaultValue={def}>
                <option value="">Choose…</option>
                {f.options?.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : f.type === 'textarea' || f.type === 'longtext' ? (
              <textarea {...common} rows={4} defaultValue={def} maxLength={5000} />
            ) : (
              <input {...common} type={INPUT_TYPES[f.type] || 'text'} defaultValue={def} maxLength={255} autoComplete={f.apiName === 'name' ? 'name' : f.apiName === 'email' ? 'email' : f.apiName === 'mobile' ? 'tel' : undefined} />
            )}
            {err && <p className="mt-1 text-xs text-red-700">{err}</p>}
          </div>
        );
      })}
      <button type="submit" className="btn-primary w-full justify-center !bg-slate-900" disabled={pending}>
        {pending ? 'Sending…' : 'Send enquiry'}
      </button>
      <p className="text-center text-[11px] text-muted">Your details go only to {orgName}.</p>
    </form>
  );
}
