'use client';

import { StatusToggle } from '@/components/ui/status-toggle';
import { setAutomationActive } from '@/lib/automation/actions';

/** Active / Inactive switch on the automations list. */
export function AutomationToggle({ objectApi, id, isActive, label }: { objectApi: string; id: string; isActive: boolean; label?: string }) {
  return <StatusToggle isActive={isActive} label={label} action={(next) => setAutomationActive(objectApi, id, next)} />;
}
