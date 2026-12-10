'use client';

import { ActiveSwitch } from '@/components/ui/status-toggle';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useTransition } from 'react';
import { ChevronDown, ListTodo, Mail, MessageCircle, PencilLine, Plus, ReceiptText, Trash2, UserRoundCheck, X } from 'lucide-react';
import type { AutomationAction, FilterCondition } from '@/lib/db/schema';
import { deleteAutomation, saveAutomation, type AutomationInput } from '@/lib/automation/actions';
import {
  ACTIONS,
  CONDITION_OPERATORS,
  defaultAction,
  MAX_ACTIONS,
  MAX_CONDITIONS,
  summarizeAction,
  TRIGGERS,
  UPDATE_MODES,
  type ActionType,
  type Option,
} from '@/lib/automation/catalog';
import type { AutomationFormData, SimpleField } from '@/lib/automation/form-data';

const ICONS: Record<ActionType, typeof Mail> = { email: Mail, whatsapp: MessageCircle, updateField: PencilLine, followUp: ListTodo, assignOwner: UserRoundCheck, draftInvoice: ReceiptText };

type Patch<T> = (p: Partial<T>) => void;

export function AutomationForm({ id, initial, data }: { id: string | null; initial: AutomationInput; data: AutomationFormData }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [open, setOpen] = useState<number | null>(initial.actions.length ? null : -1);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const back = `/setup/objects/${data.objectApi}/automations`;
  const obj = data.objectLabel.toLowerCase();

  const labels = new Map<string, string>();
  for (const o of [...data.mergeFields, ...data.emailOptions, ...data.phoneOptions]) labels.set(o.path, o.label);
  for (const t of data.targets) for (const f of t.fields) labels.set(t.key === 'this' ? f.apiName : `${t.key}.${f.apiName}`, t.key === 'this' ? f.label : `${t.label.replace(/^Linked /, '')} › ${f.label}`);
  const labelOf = (p: string) => labels.get(p) ?? p;

  const setCond = (i: number, c: Partial<FilterCondition>) => setV({ ...v, conditions: v.conditions.map((x, j) => (j === i ? { ...x, ...c } : x)) });
  const setAction = (i: number, a: Partial<AutomationAction>) => setV({ ...v, actions: v.actions.map((x, j) => (j === i ? ({ ...x, ...a } as AutomationAction) : x)) });
  const addAction = (type: ActionType) => {
    setV({ ...v, actions: [...v.actions, defaultAction(type, data)] });
    setOpen(v.actions.length);
  };

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <section className="card flex flex-wrap items-end gap-4 p-5">
        <label className="block min-w-64 flex-1">
          <span className="mb-1 block text-xs font-medium">Automation name *</span>
          <input className="field-input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder={`e.g. Welcome email for new ${data.objectLabel.toLowerCase()}`} />
        </label>
        <div className="pb-1.5">
          <ActiveSwitch checked={v.isActive} onChange={(isActive) => setV({ ...v, isActive })} />
        </div>
      </section>

      {/* Step 1 */}
      <Step n={1} title="When should it run?">
        <div className="grid gap-2 sm:grid-cols-3">
          {TRIGGERS.map((t) => (
            <label
              key={t.value}
              className={`cursor-pointer rounded-lg border p-3 transition ${v.trigger === t.value ? 'border-[var(--el-primary)] bg-el-tint' : 'border-line hover:bg-gray-50'}`}
            >
              <input type="radio" name="trigger" className="sr-only" checked={v.trigger === t.value} onChange={() => setV({ ...v, trigger: t.value })} />
              <span className="block text-sm font-medium">{t.label(obj)}</span>
              <span className="mt-0.5 block text-xs text-muted">{t.hint}</span>
            </label>
          ))}
        </div>
      </Step>

      {/* Step 2 */}
      <Step n={2} title="Only if…" subtitle="Optional. Leave empty to run for every record.">
        {v.conditions.length > 0 && (
          <div className="space-y-2">
            {v.conditions.map((c, i) => (
              <ConditionRow key={i} c={c} first={i === 0} fields={data.fields} onChange={(p) => setCond(i, p)} onRemove={() => setV({ ...v, conditions: v.conditions.filter((_, j) => j !== i) })} />
            ))}
          </div>
        )}
        {v.conditions.length < MAX_CONDITIONS && (
          <button
            type="button"
            className="btn-secondary mt-2"
            onClick={() => setV({ ...v, conditions: [...v.conditions, { field: data.fields.find((f) => f.values?.length)?.apiName ?? data.fields[0]?.apiName ?? 'name', operator: 'equals', value: '' }] })}
          >
            <Plus className="h-4 w-4" /> Add condition
          </button>
        )}
        {v.trigger !== 'created' && v.conditions.length > 0 && (
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--el-primary)]" checked={v.onlyWhenNewlyMet} onChange={(e) => setV({ ...v, onlyWhenNewlyMet: e.target.checked })} />
            <span>
              Run only once, when a {obj} <em>starts</em> to match
              <span className="block text-xs text-muted">Recommended: stops repeat emails each time someone edits a record that already matches.</span>
            </span>
          </label>
        )}
      </Step>

      {/* Step 3 */}
      <Step n={3} title="Do this">
        <div className="space-y-2">
          {v.actions.map((a, i) => {
            const Icon = ICONS[a.type];
            const isOpen = open === i;
            return (
              <div key={i} className="rounded-lg border border-line">
                <div className="flex items-center gap-3 px-3 py-2.5">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-el-tint text-el-dark">
                    <Icon className="h-4 w-4" />
                  </span>
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen(isOpen ? null : i)} aria-expanded={isOpen}>
                    <span className="block text-sm font-medium">
                      {i + 1}. {ACTIONS.find((x) => x.type === a.type)?.label}
                    </span>
                    {!isOpen && <span className="block truncate text-xs text-muted">{summarizeAction(a, labelOf)}</span>}
                  </button>
                  <button type="button" className="rounded p-1 text-gray-500 hover:bg-gray-100" onClick={() => setOpen(isOpen ? null : i)} aria-label={isOpen ? 'Collapse' : 'Edit'}>
                    <ChevronDown className={`h-4 w-4 transition ${isOpen ? 'rotate-180' : ''}`} />
                  </button>
                  <button
                    type="button"
                    className="rounded p-1 text-gray-500 hover:bg-red-50 hover:text-red-600"
                    onClick={() => {
                      setV({ ...v, actions: v.actions.filter((_, j) => j !== i) });
                      setOpen(null);
                    }}
                    aria-label="Remove action"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                {isOpen && (
                  <div className="border-t border-line p-4">
                    <ActionEditor a={a} data={data} onChange={(p) => setAction(i, p)} />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {v.actions.length < MAX_ACTIONS && (
          <div className={v.actions.length ? 'mt-4' : ''}>
            <div className="mb-2 text-xs font-medium text-muted">{v.actions.length ? 'Add another action' : 'Choose an action'}</div>
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {ACTIONS.filter((t) => (t.type !== 'followUp' || data.hasFollowUp) && (t.type !== 'draftInvoice' || data.canDraftInvoice)).map((t) => {
                const Icon = ICONS[t.type];
                return (
                  <button key={t.type} type="button" onClick={() => addAction(t.type)} className="rounded-lg border border-dashed border-line p-3 text-left transition hover:border-[var(--el-primary)] hover:bg-el-tint">
                    <Icon className="h-5 w-5 text-el" />
                    <span className="mt-2 block text-sm font-medium">{t.label}</span>
                    <span className="block text-xs text-muted">{t.description}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </Step>

      <div className="flex gap-2">
        <Link href={back} className="btn-secondary">
          Cancel
        </Link>
        <button
          className="btn-primary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await saveAutomation(data.objectApi, id, v);
              if (!r.ok) return setError(r.error);
              router.push(back);
              router.refresh();
            })
          }
        >
          {pending ? 'Saving…' : 'Save'}
        </button>
        {id && (
          <button
            className="btn-danger ml-auto"
            disabled={pending}
            onClick={() =>
              start(async () => {
                if (!confirm('Delete this automation? Its run history is deleted too.')) return;
                const r = await deleteAutomation(data.objectApi, id);
                if (!r.ok) return setError(r.error);
                router.push(back);
                router.refresh();
              })
            }
          >
            <Trash2 className="h-4 w-4" /> Delete
          </button>
        )}
      </div>
    </div>
  );
}

function Step({ n, title, subtitle, children }: { n: number; title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center gap-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--el-primary)] text-sm font-semibold text-white">{n}</span>
        <div>
          <h3 className="font-semibold">{title}</h3>
          {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Conditions                                                          */
/* ------------------------------------------------------------------ */

function ConditionRow({ c, first, fields, onChange, onRemove }: { c: FilterCondition; first: boolean; fields: SimpleField[]; onChange: Patch<FilterCondition>; onRemove: () => void }) {
  const field = fields.find((f) => f.apiName === c.field);
  const numeric = field && ['number', 'currency', 'percent'].includes(field.type);
  const ops = CONDITION_OPERATORS.filter((o) => !o.numeric || numeric).filter((o) => field?.type !== 'checkbox' || o.value === 'equals');
  const op = CONDITION_OPERATORS.find((o) => o.value === c.operator);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-10 text-xs font-medium text-muted">{first ? 'If' : 'and'}</span>
      <select
        className="field-input w-auto min-w-44 flex-1"
        value={c.field}
        onChange={(e) => {
          const f = fields.find((x) => x.apiName === e.target.value);
          onChange({ field: e.target.value, operator: 'equals', value: f?.type === 'checkbox' ? 'true' : '' });
        }}
        aria-label="Field"
      >
        {fields.map((f) => (
          <option key={f.apiName} value={f.apiName}>
            {f.label}
          </option>
        ))}
      </select>
      <select className="field-input w-auto" value={c.operator} onChange={(e) => onChange({ operator: e.target.value as FilterCondition['operator'] })} aria-label="Comparison">
        {ops.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {!op?.noValue && field && (
        <div className="min-w-40 flex-1">
          <ValueInput field={field} value={c.value ?? ''} onChange={(value) => onChange({ value })} />
        </div>
      )}
      <button type="button" className="rounded p-1.5 text-gray-500 hover:bg-gray-100" onClick={onRemove} aria-label="Remove condition">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/** A value box that fits the field: dropdown values, Yes/No, date or number. */
function ValueInput({ field, value, onChange }: { field: SimpleField; value: string; onChange: (v: string) => void }) {
  if (field.values?.length)
    return (
      <select className="field-input" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Value">
        <option value="">Choose…</option>
        {field.values.map((x) => (
          <option key={x} value={x}>
            {x}
          </option>
        ))}
      </select>
    );
  if (field.type === 'checkbox')
    return (
      <select className="field-input" value={value === 'true' ? 'true' : 'false'} onChange={(e) => onChange(e.target.value)} aria-label="Value">
        <option value="true">Yes (ticked)</option>
        <option value="false">No (not ticked)</option>
      </select>
    );
  const type = field.type === 'date' ? 'date' : field.type === 'datetime' ? 'datetime-local' : ['number', 'currency', 'percent'].includes(field.type) ? 'number' : 'text';
  return <input className="field-input" type={type} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Value" />;
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

function ActionEditor({ a, data, onChange }: { a: AutomationAction; data: AutomationFormData; onChange: Patch<AutomationAction> }) {
  switch (a.type) {
    case 'email':
      return <EmailEditor a={a} data={data} onChange={onChange as Patch<typeof a>} />;
    case 'whatsapp':
      return (
        <div className="space-y-3">
          <Labeled label="Send to">
            <select className="field-input" value={a.to} onChange={(e) => onChange({ to: e.target.value })}>
              {data.phoneOptions.map((o) => (
                <option key={o.path} value={o.path}>
                  {o.label}
                </option>
              ))}
            </select>
          </Labeled>
          <MergeText label="Message" value={a.message} onChange={(message) => onChange({ message })} fields={data.mergeFields} multiline placeholder="Hi {{name}}, thank you for your enquiry…" />
          <p className="text-xs text-muted">10-digit Indian mobiles get +91 added automatically.</p>
        </div>
      );
    case 'updateField':
      return <UpdateEditor a={a} data={data} onChange={onChange as Patch<typeof a>} />;
    case 'followUp':
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <MergeText label="Subject" value={a.subject} onChange={(subject) => onChange({ subject })} fields={data.mergeFields} />
          </div>
          <Labeled label="Due">
            <div className="flex items-center gap-2">
              <span className="text-sm">in</span>
              <input type="number" min={0} max={365} className="field-input w-24" value={a.dueInDays} onChange={(e) => onChange({ dueInDays: Number(e.target.value) })} />
              <span className="text-sm">days</span>
            </div>
          </Labeled>
          <Labeled label="Priority">
            <select className="field-input" value={a.priority} onChange={(e) => onChange({ priority: e.target.value })}>
              {data.followUpPriorities.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </Labeled>
          <Labeled label="Assign to">
            <UserSelect value={a.assignTo} onChange={(assignTo) => onChange({ assignTo })} users={data.users} relative />
          </Labeled>
        </div>
      );
    case 'assignOwner':
      return (
        <Labeled label="New owner">
          <UserSelect value={a.userId} onChange={(userId) => onChange({ userId })} users={data.users} />
        </Labeled>
      );
    case 'draftInvoice':
      return (
        <div className="space-y-2 text-sm">
          <p className="text-muted">
            {data.objectApi === 'SalesOrder'
              ? 'An invoice with the order’s lines, addresses and customer. Each order is invoiced once.'
              : data.objectApi === 'StockMove'
                ? 'For deliveries: the delivered product and quantity, at the price on its sales order. Each delivery is invoiced once.'
                : 'The billable hours not invoiced yet, at the timesheet’s or the project’s hourly rate. The timesheets are marked Invoiced.'}
          </p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={a.issue} onChange={(e) => onChange({ issue: e.target.checked })} />
            Issue it straight away (otherwise it stays a draft to check)
          </label>
        </div>
      );
  }
}

function EmailEditor({ a, data, onChange }: { a: Extract<AutomationAction, { type: 'email' }>; data: AutomationFormData; onChange: Patch<typeof a> }) {
  const toggle = (path: string) => onChange({ to: a.to.includes(path) ? a.to.filter((p) => p !== path) : [...a.to, path] });
  return (
    <div className="space-y-3">
      <Labeled label="Send to" group>
        <div className="flex flex-wrap gap-2">
          {data.emailOptions.map((o) => {
            const on = a.to.includes(o.path);
            return (
              <button
                key={o.path}
                type="button"
                onClick={() => toggle(o.path)}
                aria-pressed={on}
                className={`rounded-full border px-3 py-1 text-sm transition ${on ? 'border-[var(--el-primary)] bg-el-tint text-el-dark' : 'border-line text-gray-700 hover:bg-gray-50'}`}
              >
                {o.label}
              </button>
            );
          })}
        </div>
        <input className="field-input mt-2" value={a.otherTo || ''} onChange={(e) => onChange({ otherTo: e.target.value })} placeholder="Other addresses (optional), e.g. sales@yourcompany.in" />
      </Labeled>
      <Labeled label="From" group>
        <div className="inline-flex overflow-hidden rounded-md border border-line">
          {(
            [
              ['owner', 'Record owner'],
              ['currentUser', 'Person who saved'],
              ['company', 'Company name'],
            ] as const
          ).map(([val, label]) => (
            <button key={val} type="button" onClick={() => onChange({ from: val })} className={`px-3 py-1.5 text-sm ${a.from === val ? 'bg-[var(--el-primary)] text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>
              {label}
            </button>
          ))}
        </div>
        <span className="mt-1 block text-xs text-muted">Replies go to the sender’s email.</span>
      </Labeled>
      <MergeText label="Subject" value={a.subject} onChange={(subject) => onChange({ subject })} fields={data.mergeFields} placeholder="e.g. Thank you for your enquiry, {{name}}" />
      <MergeText label="Message" value={a.body} onChange={(body) => onChange({ body })} fields={data.mergeFields} multiline placeholder={'Dear customer,\n\nThank you for contacting us…'} />
    </div>
  );
}

function UpdateEditor({ a, data, onChange }: { a: Extract<AutomationAction, { type: 'updateField' }>; data: AutomationFormData; onChange: Patch<typeof a> }) {
  const target = data.targets.find((t) => t.key === a.target) ?? data.targets[0];
  const field = target.fields.find((f) => f.apiName === a.field);
  const isDate = field?.type === 'date' || field?.type === 'datetime';
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {data.targets.length > 1 && (
        <Labeled label="Record to update">
          <select className="field-input" value={target.key} onChange={(e) => onChange({ target: e.target.value, field: '', mode: 'value', value: '' })}>
            {data.targets.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
        </Labeled>
      )}
      <Labeled label="Field">
        <select
          className="field-input"
          value={a.field}
          onChange={(e) => {
            const f = target.fields.find((x) => x.apiName === e.target.value);
            onChange({ field: e.target.value, mode: 'value', value: f?.type === 'checkbox' ? 'true' : '' });
          }}
        >
          <option value="">Choose a field…</option>
          {target.fields.map((f) => (
            <option key={f.apiName} value={f.apiName}>
              {f.label}
            </option>
          ))}
        </select>
      </Labeled>
      {field && (
        <>
          <Labeled label="Set it to">
            <select className="field-input" value={a.mode} onChange={(e) => onChange({ mode: e.target.value as typeof a.mode })}>
              {UPDATE_MODES.filter((m) => m.value !== 'today' || isDate).map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </Labeled>
          {a.mode === 'value' && (
            <Labeled label="Value">
              <ValueInput field={field} value={a.value ?? ''} onChange={(value) => onChange({ value })} />
            </Labeled>
          )}
          {a.mode === 'copy' && (
            <Labeled label={`Copy from this ${data.objectLabel.toLowerCase()}’s`}>
              <select className="field-input" value={a.source ?? ''} onChange={(e) => onChange({ source: e.target.value })}>
                <option value="">Choose a field…</option>
                {data.mergeFields.map((m) => (
                  <option key={m.path} value={m.path}>
                    {m.label}
                  </option>
                ))}
              </select>
            </Labeled>
          )}
          {a.mode === 'today' && (
            <Labeled label="Days to add">
              <input type="number" min={-365} max={365} className="field-input" value={a.days ?? 0} onChange={(e) => onChange({ days: Number(e.target.value) })} />
            </Labeled>
          )}
        </>
      )}
    </div>
  );
}

function UserSelect({ value, onChange, users, relative }: { value: string; onChange: (v: string) => void; users: { id: string; name: string }[]; relative?: boolean }) {
  return (
    <select className="field-input" value={value} onChange={(e) => onChange(e.target.value)}>
      {!relative && <option value="">Choose a user…</option>}
      {relative && (
        <>
          <option value="owner">Record owner</option>
          <option value="currentUser">Person who saved</option>
        </>
      )}
      <optgroup label="Team members">
        {users.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

/** A caption for one control (a real <label>), or for a set of buttons (group named by the caption). */
function Labeled({ label, group, children }: { label: string; group?: boolean; children: React.ReactNode }) {
  const id = useId();
  if (group)
    return (
      <div role="group" aria-labelledby={id}>
        <span id={id} className="mb-1 block text-xs font-medium">
          {label}
        </span>
        {children}
      </div>
    );
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium">{label}</span>
      {children}
    </label>
  );
}

/** Text box with an "Insert field" picker that drops {{field}} at the cursor. */
function MergeText({ label, value, onChange, fields, multiline, placeholder }: { label: string; value: string; onChange: (v: string) => void; fields: Option[]; multiline?: boolean; placeholder?: string }) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const id = useId();
  const insert = (path: string) => {
    const el = ref.current;
    const token = `{{${path}}}`;
    const at = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? at;
    onChange(value.slice(0, at) + token + value.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  };
  return (
    <div>
      <div className="mb-1 flex items-center">
        <label htmlFor={id} className="text-xs font-medium">
          {label}
        </label>
        <select className="ml-auto rounded border border-line bg-white px-2 py-0.5 text-xs text-el" value="" onChange={(e) => e.target.value && insert(e.target.value)} aria-label={`Insert field into ${label}`}>
          <option value="">+ Insert field</option>
          {fields.map((f) => (
            <option key={f.path} value={f.path}>
              {f.label}
            </option>
          ))}
        </select>
      </div>
      {multiline ? (
        <textarea id={id} ref={ref} rows={6} className="field-input font-[inherit]" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      ) : (
        <input id={id} ref={ref} className="field-input" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      )}
    </div>
  );
}
