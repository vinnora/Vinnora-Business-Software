'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Pencil } from 'lucide-react';
import { StatusToggle } from '@/components/ui/status-toggle';
import { customiseAutomationTemplate, setAutomationTemplate } from '@/lib/automation/actions';
import { customiseAlertTemplate, setAlertTemplate, setValidationRuleActive } from '@/lib/setup/actions';

type Kind = 'automation' | 'alert';

/** Active / Inactive switch for a ready-made template (copies it into the workspace the first time). */
export function TemplateToggle({ kind, objectApi, templateKey, isActive, label }: { kind: Kind; objectApi: string; templateKey: string; isActive: boolean; label: string }) {
  return (
    <StatusToggle
      isActive={isActive}
      label={label}
      action={(next) => (kind === 'automation' ? setAutomationTemplate(objectApi, templateKey, next) : setAlertTemplate(objectApi, templateKey, next))}
    />
  );
}

/** Active / Inactive switch for an alert rule the workspace already has. */
export function AlertRuleToggle({ objectApi, id, isActive, label }: { objectApi: string; id: string; isActive: boolean; label?: string }) {
  return <StatusToggle isActive={isActive} label={label} action={(next) => setValidationRuleActive(objectApi, id, next)} />;
}


/** "Customise": opens the workspace's copy of the template in the editor, creating it (switched off) if needed. */
export function CustomiseButton({ kind, objectApi, templateKey, base }: { kind: Kind; objectApi: string; templateKey: string; base: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-end">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = kind === 'automation' ? await customiseAutomationTemplate(objectApi, templateKey) : await customiseAlertTemplate(objectApi, templateKey);
            if (r.ok) router.push(`${base}/${r.id}`);
            else setError(r.error);
          })
        }
        className="inline-flex items-center gap-1 text-xs font-medium text-el hover:underline disabled:opacity-60"
      >
        <Pencil className="h-3 w-3" /> {pending ? 'Opening…' : 'Customise'}
      </button>
      {error && <span className="max-w-xs text-right text-xs text-red-700">{error}</span>}
    </span>
  );
}
