/**
 * Metadata version 16, for workspaces that already existed:
 * - every person object (First Name + Last Name) gets both fields, Last Name required and First Name
 *   not, and its records' names become "First Last" (a single name is split: the last word is the
 *   last name);
 * - "Shipping same as Billing" is added at the top of the shipping address of customers,
 *   quotations, orders and invoices;
 * - records ticked "Mobile is on WhatsApp" whose WhatsApp number is different are unticked (so the
 *   number is kept), and an empty one is filled from the mobile number.
 * Safe to run more than once. Server-only.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DB } from '@/lib/db';
import { fields, objects, pageLayouts, records } from '@/lib/db/schema';
import { FIRST_NAME, fullName, LAST_NAME, PERSON_OBJECTS, splitName } from './field-rules';
import { OLD_WHATSAPP_HELP, STANDARD_OBJECTS, WHATSAPP_HELP } from './standard-objects';

const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === '';

export async function upgradeNamesAndCopies(db: DB, orgId: string) {
  const objs = await db.select({ id: objects.id, apiName: objects.apiName, nameFieldType: objects.nameFieldType }).from(objects).where(eq(objects.orgId, orgId));
  const idOf = new Map(objs.map((o) => [o.apiName, o.id]));
  const fieldRows = await db.select({ id: fields.id, objectId: fields.objectId, apiName: fields.apiName, helpText: fields.helpText }).from(fields).where(eq(fields.orgId, orgId));
  const fieldsOf = (objectId: string) => new Set(fieldRows.filter((f) => f.objectId === objectId).map((f) => f.apiName));

  // Standard fields this version adds to objects the workspace already has.
  for (const std of STANDARD_OBJECTS) {
    const id = idOf.get(std.apiName);
    if (!id) continue;
    const wanted = std.fields.filter((f) => (PERSON_OBJECTS.has(std.apiName) && (f.apiName === FIRST_NAME || f.apiName === LAST_NAME)) || f.apiName === 'shippingSameAsBilling');
    const have = fieldsOf(id);
    const add = wanted.filter((f) => !have.has(f.apiName));
    if (!add.length) continue;
    const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${fields.sortOrder}), 0)` }).from(fields).where(eq(fields.objectId, id));
    await db.insert(fields).values(
      add.map((f, i) => ({
        orgId,
        objectId: id,
        apiName: f.apiName,
        label: f.label,
        type: f.type,
        required: Boolean(f.required),
        unique: false,
        isLocked: false,
        settings: f.settings || {},
        helpText: f.helpText || null,
        sortOrder: Number(max) + i + 1,
      })),
    );
    for (const f of add) fieldRows.push({ id: '', objectId: id, apiName: f.apiName, helpText: null });

    // "Shipping same as Billing" goes at the top of the shipping address (the first section if there is none).
    if (add.some((f) => f.apiName === 'shippingSameAsBilling')) {
      for (const l of await db.select().from(pageLayouts).where(eq(pageLayouts.objectId, id))) {
        const secs = l.layout.sections;
        if (!secs.length || secs.some((s) => s.fields.flat().includes('shippingSameAsBilling'))) continue;
        let at = secs.findIndex((s) => s.fields.flat().some((api) => api.startsWith('shipping') && api !== 'shippingCharges'));
        const col = at >= 0 ? secs[at].fields.findIndex((c) => c.some((api) => api.startsWith('shipping'))) : 0;
        if (at < 0) at = 0;
        const sections = secs.map((s, i) => (i === at ? { ...s, fields: s.fields.length ? s.fields.map((c, j) => (j === col ? ['shippingSameAsBilling', ...c] : c)) : [['shippingSameAsBilling']] } : s));
        await db.update(pageLayouts).set({ layout: { ...l.layout, sections } }).where(eq(pageLayouts.id, l.id));
      }
    }
  }

  // Person objects, standard and custom: Last Name required, First Name not, names made from them.
  const people = objs.filter((o) => o.nameFieldType !== 'autonumber' && fieldsOf(o.id).has(FIRST_NAME) && fieldsOf(o.id).has(LAST_NAME));
  for (const o of people) {
    await db.update(fields).set({ required: true }).where(and(eq(fields.objectId, o.id), eq(fields.apiName, LAST_NAME)));
    await db.update(fields).set({ required: false }).where(and(eq(fields.objectId, o.id), eq(fields.apiName, FIRST_NAME)));
    const rows = await db.select({ id: records.id, name: records.name, data: records.data }).from(records).where(eq(records.objectId, o.id));
    for (const r of rows) {
      const data = { ...(r.data || {}) } as Record<string, unknown>;
      if (blank(data[LAST_NAME])) {
        if (blank(r.name)) continue;
        const s = splitName(r.name);
        data[FIRST_NAME] = s.firstName || null;
        data[LAST_NAME] = s.lastName;
      } else if (blank(data[FIRST_NAME]) && !blank(r.name)) {
        // A full name typed apart from the last name keeps what it had: "Elavarasi" with Last Name
        // "Mahendran" becomes "Elavarasi Mahendran", not just "Mahendran".
        const full = String(r.name).replace(/\s+/g, ' ').trim();
        const last = String(data[LAST_NAME]).replace(/\s+/g, ' ').trim();
        const words = full.split(' ');
        const lastWords = last.toLowerCase().split(' ');
        const at = words.findIndex((_, i) => lastWords.every((w, j) => words[i + j]?.toLowerCase() === w));
        const rest = (at >= 0 ? [...words.slice(0, at), ...words.slice(at + lastWords.length)] : words).join(' ');
        if (rest) data[FIRST_NAME] = rest;
      }
      const name = fullName(data[FIRST_NAME], data[LAST_NAME]);
      if (name === r.name && JSON.stringify(data) === JSON.stringify(r.data)) continue;
      await db.update(records).set({ name, data }).where(eq(records.id, r.id));
    }
  }

  // WhatsApp numbers: the box and the number agree, and the help says what the box does now.
  const waObjects = objs.filter((o) => fieldsOf(o.id).has('whatsappSameAsMobile') && fieldsOf(o.id).has('whatsapp') && fieldsOf(o.id).has('mobile'));
  if (waObjects.length) {
    const oldHelp = fieldRows.filter((f) => f.apiName === 'whatsapp' && f.helpText === OLD_WHATSAPP_HELP && f.id).map((f) => f.id);
    if (oldHelp.length) await db.update(fields).set({ helpText: WHATSAPP_HELP }).where(inArray(fields.id, oldHelp));
    for (const o of waObjects) {
      const rows = await db.select({ id: records.id, data: records.data }).from(records).where(and(eq(records.objectId, o.id), sql`(${records.data}->>'whatsappSameAsMobile') = 'true'`));
      for (const r of rows) {
        const d = (r.data || {}) as Record<string, unknown>;
        const mobile = blank(d.mobile) ? '' : String(d.mobile);
        const wa = blank(d.whatsapp) ? '' : String(d.whatsapp);
        if (wa === mobile) continue;
        const data = wa ? { ...d, whatsappSameAsMobile: false } : { ...d, whatsapp: mobile };
        await db.update(records).set({ data }).where(eq(records.id, r.id));
      }
    }
  }
}
