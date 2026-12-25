'use server';

import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { audit, changes } from '@/lib/audit/log';
import { getDb } from '@/lib/db';
import { automations, type AutomationAction, type FilterCondition } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';
import { requireDeveloper, SetupError } from '@/lib/setup/guard';
import { CONDITION_OPERATORS, MAX_ACTIONS, MAX_CONDITIONS, type Trigger } from './catalog';
import { automationFormData, type AutomationFormData } from './form-data';
import { automationTemplate } from './templates';

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export interface AutomationInput {
  name: string;
  isActive: boolean;
  trigger: Trigger;
  conditions: FilterCondition[];
  onlyWhenNewlyMet: boolean;
  actions: AutomationAction[];
}

const clean = (s: unknown, max = 255) => (typeof s === 'string' ? s.trim().slice(0, max) : '');
const UUID_RE = /^[0-9a-f-]{36}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OPS = new Set(CONDITION_OPERATORS.map((o) => o.value));

async function run<T extends object>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    if (e instanceof SetupError) return { ok: false, error: e.message };
    throw e;
  }
}

function cleanAction(a: AutomationAction, n: number, d: AutomationFormData): AutomationAction {
  const err = (m: string) => {
    throw new SetupError(`Action ${n}: ${m}`);
  };
  const userIds = new Set(d.users.map((u) => u.id));
  switch (a?.type) {
    case 'email': {
      const valid = new Set(d.emailOptions.map((o) => o.path));
      const to = [...new Set((a.to || []).filter((p) => valid.has(p)))];
      const others = clean(a.otherTo, 1000)
        .split(/[,;\s]+/)
        .filter(Boolean);
      const bad = others.filter((s) => !EMAIL_RE.test(s));
      if (bad.length) err(`“${bad[0]}” is not a valid email address`);
      if (!to.length && !others.length) err('choose who receives the email');
      const subject = clean(a.subject, 200);
      const body = clean(a.body, 10000);
      if (!subject) err('add an email subject');
      if (!body) err('write the email message');
      const from = a.from === 'currentUser' || a.from === 'company' ? a.from : 'owner';
      return { type: 'email', from, to, otherTo: others.join(', '), subject, body };
    }
    case 'whatsapp': {
      if (!d.phoneOptions.some((o) => o.path === a.to)) err('choose the mobile number field');
      const message = clean(a.message, 4000);
      if (!message) err('write the WhatsApp message');
      return { type: 'whatsapp', to: a.to, message };
    }
    case 'updateField': {
      const target = d.targets.find((t) => t.key === a.target);
      if (!target) err('choose which record to update');
      const field = target!.fields.find((f) => f.apiName === a.field);
      if (!field) err('choose the field to update');
      const mode = (['value', 'copy', 'today', 'blank'] as const).includes(a.mode) ? a.mode : 'value';
      if (mode === 'today' && field!.type !== 'date' && field!.type !== 'datetime') err(`${field!.label} is not a date field`);
      if (mode === 'copy' && !d.mergeFields.some((m) => m.path === a.source)) err('choose the field to copy from');
      if (mode === 'value' && !clean(a.value, 1000) && field!.type !== 'checkbox') err(`enter the value for ${field!.label} (or choose “Empty”)`);
      if (mode === 'value' && field!.values?.length && !field!.values.includes(clean(a.value, 1000))) err(`choose a value for ${field!.label}`);
      return {
        type: 'updateField',
        target: target!.key,
        field: field!.apiName,
        mode,
        ...(mode === 'value' ? { value: field!.type === 'checkbox' ? String(a.value === 'true') : clean(a.value, 1000) } : {}),
        ...(mode === 'copy' ? { source: a.source } : {}),
        ...(mode === 'today' ? { days: Math.max(-365, Math.min(365, Math.round(Number(a.days) || 0))) } : {}),
      };
    }
    case 'followUp': {
      if (!d.hasFollowUp) err('follow-ups are not available in this workspace');
      const subject = clean(a.subject, 255);
      if (!subject) err('add a subject for the follow-up');
      const assignTo = a.assignTo === 'owner' || a.assignTo === 'currentUser' || userIds.has(a.assignTo) ? a.assignTo : err('choose who the follow-up is for');
      return {
        type: 'followUp',
        subject,
        dueInDays: Math.max(0, Math.min(365, Math.round(Number(a.dueInDays) || 0))),
        assignTo: assignTo as string,
        priority: d.followUpPriorities.includes(a.priority) ? a.priority : (d.followUpPriorities[0] ?? 'Normal'),
      };
    }
    case 'assignOwner': {
      if (!userIds.has(a.userId)) err('choose the new owner');
      return { type: 'assignOwner', userId: a.userId };
    }
    case 'draftInvoice': {
      if (!d.canDraftInvoice) err(`invoices can't be made from ${d.objectLabel.toLowerCase()} records`);
      return { type: 'draftInvoice', issue: Boolean(a.issue) };
    }
    default:
      return err('unknown action');
  }
}

type ObjectInfo = NonNullable<Awaited<ReturnType<typeof describeObject>>>;

/** Validate and tidy an automation; throws SetupError with a message for the admin. */
function normalizeAutomation(obj: ObjectInfo, d: AutomationFormData, input: AutomationInput) {
  const name = clean(input.name, 80);
  if (!name) throw new SetupError('Give the automation a name');
  const trigger: Trigger = input.trigger === 'updated' || input.trigger === 'createdOrUpdated' ? input.trigger : 'created';
  const conditions: FilterCondition[] = (input.conditions || []).slice(0, MAX_CONDITIONS).map((c, i) => {
    if (!obj.byApi[c.field]) throw new SetupError(`Condition ${i + 1}: choose a field`);
    if (!OPS.has(c.operator)) throw new SetupError(`Condition ${i + 1}: choose how to compare`);
    const noValue = c.operator === 'isBlank' || c.operator === 'isNotBlank';
    const value = noValue ? undefined : clean(c.value, 255);
    if (!noValue && !value && obj.byApi[c.field].type !== 'checkbox') throw new SetupError(`Condition ${i + 1}: enter a value`);
    return { field: c.field, operator: c.operator, ...(noValue ? {} : { value: value || 'false' }) };
  });
  if (!input.actions?.length) throw new SetupError('Add at least one action');
  if (input.actions.length > MAX_ACTIONS) throw new SetupError(`Up to ${MAX_ACTIONS} actions per automation`);
  const actions = input.actions.map((a, i) => cleanAction(a, i + 1, d));
  return { name, isActive: Boolean(input.isActive), trigger, conditions, onlyWhenNewlyMet: input.onlyWhenNewlyMet !== false, actions };
}

export async function saveAutomation(objectApi: string, id: string | null, input: AutomationInput): Promise<Result<{ id: string }>> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await describeObject(cu.org.id, objectApi);
    if (!obj) throw new SetupError('Object not found');
    const d = await automationFormData(cu.org.id, obj);
    const values = { ...normalizeAutomation(obj, d, input), updatedAt: new Date() };
    const db = await getDb();
    let savedId: string;
    if (id) {
      if (!UUID_RE.test(id)) throw new SetupError('Automation not found');
      const where = and(eq(automations.id, id), eq(automations.objectId, obj.id), eq(automations.orgId, cu.org.id));
      const [before] = await db.select().from(automations).where(where).limit(1);
      const [row] = await db.update(automations).set(values).where(where).returning({ id: automations.id });
      if (!row) throw new SetupError('Automation not found');
      savedId = row.id;
      await audit(cu, { category: 'settings', action: 'automation.saved', summary: `Updated automation "${values.name}" on ${obj.pluralLabel}`, href: `/setup/objects/${objectApi}/automations/${savedId}`, details: before && changes(before, values, ['name', 'isActive', 'trigger', 'conditions', 'onlyWhenNewlyMet', 'actions']) });
    } else {
      const [row] = await db.insert(automations).values({ orgId: cu.org.id, objectId: obj.id, ...values }).returning({ id: automations.id });
      savedId = row.id;
      await audit(cu, { category: 'settings', action: 'automation.saved', summary: `Created automation "${values.name}" on ${obj.pluralLabel}`, href: `/setup/objects/${objectApi}/automations/${savedId}`, details: { trigger: values.trigger, isActive: values.isActive, actions: values.actions.map((a) => a.type) } });
    }
    revalidatePath(`/setup/objects/${objectApi}/automations`, 'layout');
    return { id: savedId };
  });
}

/* ------------------------------------------------------------------ */
/* Ready-made automations                                              */
/* ------------------------------------------------------------------ */

/** The workspace's copy of a template, creating it (switched on or off) when there is none yet. */
async function templateRow(objectApi: string, key: string, createActive: boolean) {
  const cu = await requireDeveloper();
  const obj = await describeObject(cu.org.id, objectApi);
  const t = automationTemplate(key);
  if (!obj || !t || t.object !== obj.apiName) throw new SetupError('Ready-made automation not found');
  const db = await getDb();
  const [row] = await db
    .select({ id: automations.id })
    .from(automations)
    .where(and(eq(automations.orgId, cu.org.id), eq(automations.objectId, obj.id), eq(automations.templateKey, key)))
    .limit(1);
  if (row) return { id: row.id, created: false, db, obj, cu, t };
  const d = await automationFormData(cu.org.id, obj);
  let values;
  try {
    values = normalizeAutomation(obj, d, { name: t.name, isActive: createActive, trigger: t.trigger, conditions: t.conditions, onlyWhenNewlyMet: t.onlyWhenNewlyMet, actions: t.actions });
  } catch (e) {
    if (e instanceof SetupError) throw new SetupError(`“${t.name}” no longer fits your ${obj.label} fields (${e.message}). Choose Customise to adjust it.`);
    throw e;
  }
  const [created] = await db.insert(automations).values({ orgId: cu.org.id, objectId: obj.id, ...values, templateKey: key }).returning({ id: automations.id });
  return { id: created.id, created: true, db, obj, cu, t };
}

/** Switch a ready-made automation on or off. */
export async function setAutomationTemplate(objectApi: string, key: string, isActive: boolean): Promise<Result> {
  return run(async () => {
    const r = await templateRow(objectApi, key, isActive);
    if (!r.created) await r.db.update(automations).set({ isActive, updatedAt: new Date() }).where(and(eq(automations.id, r.id), eq(automations.orgId, r.cu.org.id)));
    await audit(r.cu, { category: 'settings', action: `automation.${isActive ? 'activated' : 'deactivated'}`, summary: `Switched ${isActive ? 'on' : 'off'} ready-made automation "${r.t.name}" on ${r.obj.pluralLabel}`, href: `/setup/objects/${objectApi}/automations/${r.id}`, details: { templateKey: key } });
    revalidatePath(`/setup/objects/${objectApi}/automations`, 'layout');
    return {};
  });
}

/** Open a ready-made automation for editing (copied into the workspace switched off if it isn't there yet). */
export async function customiseAutomationTemplate(objectApi: string, key: string): Promise<Result<{ id: string }>> {
  return run(async () => {
    const r = await templateRow(objectApi, key, false);
    if (r.created) await audit(r.cu, { category: 'settings', action: 'automation.copied', summary: `Copied ready-made automation "${r.t.name}" to ${r.obj.pluralLabel} (switched off)`, href: `/setup/objects/${objectApi}/automations/${r.id}`, details: { templateKey: key } });
    revalidatePath(`/setup/objects/${objectApi}/automations`, 'layout');
    return { id: r.id };
  });
}

export async function setAutomationActive(objectApi: string, id: string, isActive: boolean): Promise<Result> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await describeObject(cu.org.id, objectApi);
    if (!obj || !UUID_RE.test(id)) throw new SetupError('Automation not found');
    const db = await getDb();
    const [row] = await db
      .update(automations)
      .set({ isActive, updatedAt: new Date() })
      .where(and(eq(automations.id, id), eq(automations.objectId, obj.id), eq(automations.orgId, cu.org.id)))
      .returning({ name: automations.name });
    if (row) await audit(cu, { category: 'settings', action: `automation.${isActive ? 'activated' : 'deactivated'}`, summary: `${isActive ? 'Activated' : 'Deactivated'} automation "${row.name}" on ${obj.pluralLabel}`, href: `/setup/objects/${objectApi}/automations/${id}` });
    revalidatePath(`/setup/objects/${objectApi}/automations`, 'layout');
    return {};
  });
}

export async function deleteAutomation(objectApi: string, id: string): Promise<Result> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await describeObject(cu.org.id, objectApi);
    if (!obj || !UUID_RE.test(id)) throw new SetupError('Automation not found');
    const db = await getDb();
    const [row] = await db.delete(automations).where(and(eq(automations.id, id), eq(automations.objectId, obj.id), eq(automations.orgId, cu.org.id))).returning({ name: automations.name });
    if (row) await audit(cu, { category: 'settings', action: 'automation.deleted', summary: `Deleted automation "${row.name}" on ${obj.pluralLabel}`, href: null });
    revalidatePath(`/setup/objects/${objectApi}/automations`, 'layout');
    return {};
  });
}
