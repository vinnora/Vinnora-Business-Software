/**
 * Runs automations after a record is saved. Server-only.
 *
 * - Record changes (update a field, follow-up, assign owner) happen straight away, so the page the
 *   user lands on after saving already shows them.
 * - Email and WhatsApp go to the outbox and are sent once everything is saved, so saving never waits on
 *   a provider and a save that is undone sends nothing. Every run is logged in `automation_runs`.
 * - Automation changes are written directly and do not trigger further automations (no loops).
 * - Nothing here can make a save fail: an action that fails is undone and logged against the run.
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { attempt, getDb, inTransaction } from '@/lib/db';
import { automationRuns, automations, records, users, type AutomationAction, type AutomationStepResult, type FilterCondition, type OutboxMessage } from '@/lib/db/schema';
import { matchCondition } from '@/lib/data/conditions';
import { recordAccess } from '@/lib/data/access';
import { calculatedValues, canQueryField, recordGetter } from '@/lib/data/records';
import { coerceValue, FieldValueError, isBlank } from '@/lib/data/values';
import { describeObject, type FieldDef, type ObjectDef } from '@/lib/metadata/describe';
import { isRelationship } from '@/lib/metadata/field-types';
import { formatDateIN, formatDateTimeIN, formatINR, formatNumberIN, dateFromToday } from '@/lib/india';
import { updatableFields } from './form-data';
import { queueMessage, runStatus } from './outbox';
import { normalizeMobile } from './senders';

type CU = NonNullable<CurrentUser>;
type Step = AutomationStepResult;
/** A finished step, or a message to send once everything is saved. */
type Slot = Step | { action: Step['action']; send: OutboxMessage };

const UUID_RE = /^[0-9a-f-]{36}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_RECIPIENTS = 20;

/* ------------------------------------------------------------------ */
/* Record context: values, linked records, merge fields                */
/* ------------------------------------------------------------------ */

interface Linked {
  obj: ObjectDef | null;
  values: Record<string, unknown>;
  /** Only its name may be used: the record isn't shared with the person writing the message. */
  nameOnly?: boolean;
}

const USER_FIELDS: Record<string, string> = { name: 'text', email: 'email', phone: 'phone', title: 'text' };

class RecordContext {
  private linked = new Map<string, Promise<Linked | null>>();

  constructor(
    readonly cu: CU,
    readonly obj: ObjectDef,
    readonly recordId: string,
    readonly values: Record<string, unknown>,
    /** The message is a person's own: it may only say what they can see. Automations an administrator set up see everything. */
    readonly asPerson = false,
  ) {}

  private canSee(obj: ObjectDef | null, field: string): boolean {
    return !this.asPerson || !obj || canQueryField(this.cu, obj, field);
  }

  /** The record a Link field points at (a user for Owner and other user links). */
  linkedRecord(linkApi: string): Promise<Linked | null> {
    if (!this.linked.has(linkApi)) this.linked.set(linkApi, this.loadLinked(linkApi));
    return this.linked.get(linkApi)!;
  }

  private async loadLinked(linkApi: string): Promise<Linked | null> {
    const f = this.obj.byApi[linkApi];
    const id = this.values[linkApi];
    if (!f || !isRelationship(f.type) || typeof id !== 'string' || !UUID_RE.test(id)) return null;
    const db = await getDb();
    const orgId = this.cu.org.id;
    if (f.settings.referenceTo === 'User') {
      const [u] = await db
        .select({ name: users.name, email: users.email, phone: users.phone, title: users.title })
        .from(users)
        .where(and(eq(users.id, id), eq(users.orgId, orgId)))
        .limit(1);
      return u ? { obj: null, values: u } : null;
    }
    const target = await describeObject(orgId, f.settings.referenceTo!);
    if (!target) return null;
    const [row] = await db
      .select()
      .from(records)
      .where(and(eq(records.id, id), eq(records.orgId, orgId), eq(records.objectId, target.id), eq(records.isDeleted, false)))
      .limit(1);
    // Totals and formulas too, so messages can quote e.g. {{account.currentBalance}} or {{invoice.balanceDue}}.
    if (!row) return null;
    const nameOnly = this.asPerson && !recordAccess(this.cu, target, row).read;
    return { obj: target, nameOnly, values: nameOnly ? { name: row.name } : await calculatedValues(this.cu, target, row.id, { ...row.data, name: row.name, ownerId: row.ownerId }) };
  }

  private calc: Promise<Record<string, unknown>> | null = null;

  /** This record's values with totals and formulas worked out (formulas may depend on totals). */
  private calculated(): Promise<Record<string, unknown>> {
    this.calc ??= calculatedValues(this.cu, this.obj, this.recordId, this.values);
    return this.calc;
  }

  /** Change a value of this record (after an automation updated it). */
  set(field: string, value: unknown) {
    this.values[field] = value;
    this.calc = null;
  }

  /** Raw value at a path ("status", "customer.email", "ownerId.email") with its field and Link display name. */
  async raw(path: string): Promise<{ value: unknown; field: Pick<FieldDef, 'type' | 'settings'> | null; refName?: string }> {
    const [head, sub] = path.split('.', 2);
    if (!this.canSee(this.obj, head)) return { value: null, field: null };
    if (!sub) {
      const field = this.obj.byApi[head] ?? null;
      const value =
        field && (field.type === 'rollup' || field.type === 'formula') ? ((await this.calculated())[head] ?? null) : recordGetter(this.cu, this.obj, this.values)(head);
      const refName = field && isRelationship(field.type) ? String((await this.linkedRecord(head))?.values.name ?? '') : undefined;
      return { value, field, refName };
    }
    const rec = await this.linkedRecord(head);
    if (!rec || (rec.nameOnly && sub !== 'name') || !this.canSee(rec.obj, sub)) return { value: null, field: null };
    const field = rec.obj ? (rec.obj.byApi[sub] ?? null) : USER_FIELDS[sub] ? { type: USER_FIELDS[sub], settings: {} } : null;
    return { value: rec.values[sub] ?? null, field };
  }

  async text(path: string): Promise<string> {
    const { value, field, refName } = await this.raw(path);
    return formatValue(field, value, refName);
  }

  /** Replace {{path}} merge fields. */
  async render(template: string): Promise<string> {
    const paths = [...new Set([...template.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]))];
    const map = new Map<string, string>();
    for (const p of paths) map.set(p, await this.text(p));
    return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, p: string) => map.get(p) ?? '');
  }
}

function formatValue(field: Pick<FieldDef, 'type' | 'settings'> | null, value: unknown, refName?: string): string {
  if (isBlank(value)) return '';
  if (!field) return Array.isArray(value) ? value.join(', ') : String(value);
  if (isRelationship(field.type)) return refName || '';
  const type = field.type === 'formula' || field.type === 'rollup' ? field.settings.returnType || 'text' : field.type;
  const scale = field.settings.scale;
  switch (type) {
    case 'currency':
      return formatINR(value, { decimals: scale ?? 2 });
    case 'number':
      return formatNumberIN(value, scale ?? (Number.isInteger(Number(value)) ? 0 : 2));
    case 'percent':
      return `${formatNumberIN(value, scale ?? 2)}%`;
    case 'checkbox':
      return value === true || value === 'true' ? 'Yes' : 'No';
    case 'date':
      return formatDateIN(value);
    case 'datetime':
      return formatDateTimeIN(value);
    default:
      return Array.isArray(value) ? value.join(', ') : String(value);
  }
}

async function activeUser(orgId: string, id: unknown) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) return null;
  const db = await getDb();
  const [u] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(and(eq(users.id, id), eq(users.orgId, orgId), eq(users.isActive, true)))
    .limit(1);
  return u ?? null;
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

const skipped = (action: Step['action'], message: string): Step => ({ action, status: 'skipped', message });
const done = (action: Step['action'], message: string): Step => ({ action, status: 'done', message });

async function runAction(ctx: RecordContext, a: AutomationAction): Promise<Slot> {
  const { cu, obj } = ctx;
  const db = await getDb();

  switch (a.type) {
    case 'email': {
      const to = new Set<string>();
      for (const p of a.to) {
        const { value } = await ctx.raw(p);
        if (typeof value === 'string' && EMAIL_RE.test(value.trim())) to.add(value.trim().toLowerCase());
      }
      for (const s of (a.otherTo || '').split(/[,;\s]+/)) if (EMAIL_RE.test(s)) to.add(s.toLowerCase());
      if (!to.size) return skipped('email', 'No email address found on the record');
      const subject = (await ctx.render(a.subject)).trim().slice(0, 200) || obj.label;
      const text = await ctx.render(a.body);
      const owner = await activeUser(cu.org.id, ctx.values.ownerId);
      const sender = a.from === 'currentUser' ? cu.user : a.from === 'owner' ? (owner ?? cu.user) : null;
      const fromName = sender ? `${sender.name} (${cu.org.name})` : cu.org.name;
      const replyTo = sender?.email ?? owner?.email ?? null;
      const recipients = [...to].slice(0, MAX_RECIPIENTS);
      return { action: 'email', send: { kind: 'email', payload: { fromName, replyTo, to: recipients, subject, text } } };
    }

    case 'whatsapp': {
      const { value } = await ctx.raw(a.to);
      const to = typeof value === 'string' ? normalizeMobile(value) : null;
      if (!to) return skipped('whatsapp', 'No valid mobile number on the record');
      const text = (await ctx.render(a.message)).trim();
      if (!text) return skipped('whatsapp', 'The message is empty');
      return { action: 'whatsapp', send: { kind: 'whatsapp', payload: { to, text } } };
    }

    case 'updateField': {
      let target: ObjectDef | null = obj;
      let targetId: unknown = ctx.recordId;
      if (a.target !== 'this') {
        const link = obj.byApi[a.target];
        if (!link || !isRelationship(link.type)) return skipped('updateField', 'The link field no longer exists');
        target = await describeObject(cu.org.id, link.settings.referenceTo!);
        targetId = ctx.values[a.target];
        if (!target) return skipped('updateField', 'The linked object no longer exists');
        if (typeof targetId !== 'string' || !UUID_RE.test(targetId)) return skipped('updateField', `No ${link.label} is linked to this record`);
      }
      const field = target.byApi[a.field];
      if (!field || !updatableFields(target).some((f) => f.apiName === a.field)) return skipped('updateField', 'The field can no longer be updated');

      let raw: unknown;
      if (a.mode === 'value') raw = a.value;
      else if (a.mode === 'copy') raw = (await ctx.raw(a.source || '')).value;
      else if (a.mode === 'today') raw = field.type === 'datetime' ? new Date(Date.now() + (a.days || 0) * 86_400_000).toISOString() : dateFromToday(cu.org.timezone, a.days || 0);
      let value: unknown;
      try {
        value = a.mode === 'blank' ? (field.type === 'checkbox' ? false : undefined) : coerceValue(field, raw);
      } catch (e) {
        if (e instanceof FieldValueError) return { action: 'updateField', status: 'failed', message: e.message };
        throw e;
      }

      const where = and(eq(records.id, targetId as string), eq(records.orgId, cu.org.id), eq(records.objectId, target.id), eq(records.isDeleted, false));
      let set: Partial<typeof records.$inferInsert>;
      if (a.field === 'name') {
        if (isBlank(value)) return skipped('updateField', `${field.label} can't be empty`);
        set = { name: String(value) };
      } else if (value === undefined) {
        set = { data: sql`${records.data} - ${a.field}::text` as unknown as Record<string, unknown> };
      } else {
        set = { data: sql`${records.data} || ${JSON.stringify({ [a.field]: value })}::jsonb` as unknown as Record<string, unknown> };
      }
      const updated = await db
        .update(records)
        .set({ ...set, updatedAt: new Date() })
        .where(where)
        .returning({ id: records.id });
      if (!updated.length) return skipped('updateField', 'The record to update was not found');
      if (target === obj) ctx.set(a.field, value);
      const where_ = target === obj ? '' : ` on ${target.label}`;
      return done('updateField', `${field.label}${where_} set to ${formatValue(field, value) || 'empty'}`);
    }

    case 'followUp': {
      const fu = await describeObject(cu.org.id, 'FollowUp');
      if (!fu) return skipped('followUp', 'The Follow-up object is not available');
      const assignee =
        a.assignTo === 'owner' ? await activeUser(cu.org.id, ctx.values.ownerId) : a.assignTo === 'currentUser' ? cu.user : await activeUser(cu.org.id, a.assignTo);
      const ownerId = assignee?.id ?? cu.user.id;
      const subject = (await ctx.render(a.subject)).trim().slice(0, 255) || `Follow up on ${ctx.values.name ?? obj.label}`;
      const dueDate = dateFromToday(cu.org.timezone, a.dueInDays);
      const allowed = (name: string, v: string) => fu.byApi[name]?.settings.values?.some((x) => x.value === v && x.isActive !== false);
      const data: Record<string, unknown> = { status: 'Open', dueDate, relatedObject: obj.apiName, relatedId: ctx.recordId };
      if (allowed('priority', a.priority)) data.priority = a.priority;
      const defType = fu.byApi.type?.settings.values?.find((v) => v.isDefault)?.value;
      if (defType) data.type = defType;
      if (obj.apiName === 'Contact') data.contact = ctx.recordId;
      else if (obj.byApi.contact?.settings.referenceTo === 'Contact' && typeof ctx.values.contact === 'string') data.contact = ctx.values.contact;
      await db.insert(records).values({ orgId: cu.org.id, objectId: fu.id, name: subject, data, ownerId, createdById: cu.user.id, updatedById: cu.user.id });
      return done('followUp', `Follow-up “${subject}” due ${formatDateIN(dueDate)}${assignee ? ` for ${assignee.name}` : ''}`);
    }

    case 'assignOwner': {
      const u = await activeUser(cu.org.id, a.userId);
      if (!u) return skipped('assignOwner', 'The chosen user is no longer active');
      if (ctx.values.ownerId === u.id) return skipped('assignOwner', `${u.name} already owns this record`);
      await db.update(records).set({ ownerId: u.id, updatedAt: new Date() }).where(and(eq(records.id, ctx.recordId), eq(records.orgId, cu.org.id)));
      ctx.values.ownerId = u.id;
      return done('assignOwner', `Assigned to ${u.name}`);
    }

    case 'draftInvoice': {
      // Loaded lazily: it saves records, which run automations.
      const { draftInvoiceFrom } = await import('@/lib/finance/draft-invoice');
      const r = await draftInvoiceFrom(cu, obj.apiName, ctx.recordId, ctx.values);
      if (!r.ok) return skipped('draftInvoice', r.reason);
      if (a.issue) {
        const { saveRecord } = await import('@/lib/data/records');
        try {
          await saveRecord(cu, 'Invoice', r.id, { status: 'Issued' });
        } catch (e) {
          return { action: 'draftInvoice', status: 'failed', message: `Draft invoice ${r.name} created but not issued: ${e instanceof Error ? e.message : String(e)}` };
        }
      }
      return done('draftInvoice', `${a.issue ? 'Issued' : 'Draft'} invoice ${r.name} with ${r.lines} line${r.lines === 1 ? '' : 's'}`);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

/**
 * Called by the record service after every create / edit. `values` are the saved values; `prior`
 * the values before the edit (null for a new record).
 */
export async function runAutomations(cu: CU, obj: ObjectDef, recordId: string, values: Record<string, unknown>, prior: Record<string, unknown> | null) {
  await attempt('[automations]', async () => {
    const db = await getDb();
    const isNew = !prior;
    const list = (
      await db
        .select()
        .from(automations)
        .where(and(eq(automations.orgId, cu.org.id), eq(automations.objectId, obj.id), eq(automations.isActive, true)))
        .orderBy(asc(automations.createdAt))
    ).filter((a) => a.trigger === 'createdOrUpdated' || a.trigger === (isNew ? 'created' : 'updated'));
    if (!list.length) return;

    const ctx = new RecordContext(cu, obj, recordId, { ...values });
    const matches = (vals: Record<string, unknown>, conds: FilterCondition[]) => {
      const get = recordGetter(cu, obj, vals);
      return conds.every((c) => matchCondition(get(c.field), c));
    };

    const pending: { automationId: string; slots: Slot[] }[] = [];
    for (const a of list) {
      const conds = a.conditions.filter((c) => obj.byApi[c.field]);
      if (!matches(ctx.values, conds)) continue;
      // On edits, by default only run when the record *starts* matching (not on every later edit).
      if (prior && a.onlyWhenNewlyMet && conds.length && matches(prior, conds)) continue;
      const slots: Slot[] = [];
      for (const action of a.actions) {
        try {
          slots.push(await inTransaction(() => runAction(ctx, action)));
        } catch (e) {
          slots.push({ action: action.type, status: 'failed', message: errorMessage(e) });
        }
      }
      pending.push({ automationId: a.id, slots });
    }
    if (!pending.length) return;

    const recordName = String(ctx.values.name ?? '');
    for (const p of pending) {
      const steps = p.slots.map((s): Step => ('send' in s ? { action: s.action, status: 'sending', message: s.action === 'email' ? 'Email being sent' : 'WhatsApp being sent' } : s));
      const [run] = await db.insert(automationRuns).values({ orgId: cu.org.id, automationId: p.automationId, recordId, recordName, status: runStatus(steps), steps }).returning({ id: automationRuns.id });
      for (const [step, s] of p.slots.entries()) if ('send' in s) await queueMessage(cu.org.id, s.send, { id: run.id, step });
    }
  });
}

/**
 * Fills {{path}} merge fields from a record, as automation messages do (email templates use it). Written
 * by a person, it says only what they can see; `system` is for messages the workspace itself sends.
 */
export async function renderTemplate(cu: CU, obj: ObjectDef, recordId: string, values: Record<string, unknown>, template: string, system = false): Promise<string> {
  return new RecordContext(cu, obj, recordId, { ...values }, !system).render(template);
}
