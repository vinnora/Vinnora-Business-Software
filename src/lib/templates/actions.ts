'use server';

/**
 * Settings → object → Templates: printed document templates (save, save as, make active, delete) and
 * ready-made email templates copied into the workspace.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import { audit, changes } from '@/lib/audit/log';
import { RecordError, saveRecord } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { orgs, type DocumentSettings, type SavedDocTemplate } from '@/lib/db/schema';
import { appSubscribed } from '@/lib/pricing';
import { DOC_TEMPLATE_APP, type DocDraft } from './documents';
import { EMAIL_SAMPLES } from './email-samples';

export type TemplateResult = { ok: true; id?: string; message?: string } | { ok: false; error: string };

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
/** "SalesOrder" → "Sales Order", for the audit trail. */
const docLabel = (object: string) => object.replace(/([a-z])([A-Z])/g, '$1 $2');

async function docAdmin(object: string) {
  const cu = await requireSetupAccess();
  if (!hasSystemPermission(cu, 'customizeApplication')) return { cu, error: "You don't have permission to change templates." };
  const app = DOC_TEMPLATE_APP[object];
  if (!app) return { cu, error: 'This record has no printed templates.' };
  if (!appSubscribed(cu.org.subscription, app)) return { cu, error: 'This template belongs to an app your plan does not include.' };
  return { cu, error: null };
}

async function patchDocuments(orgId: string, change: (d: DocumentSettings) => DocumentSettings) {
  const db = await getDb();
  const [row] = await db.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, orgId)).limit(1);
  const s = row?.settings ?? {};
  await db
    .update(orgs)
    .set({ settings: { ...s, documents: change(s.documents ?? {}) } })
    .where(eq(orgs.id, orgId));
}

/** Cleans what the editor sent; null when it is not a usable template. */
function clean(object: string, d: DocDraft, name: string): Omit<SavedDocTemplate, 'id' | 'updatedAt'> | string {
  if (!name) return 'Give the template a name.';
  const logoUrl = str(d.logoUrl, 2000);
  if (logoUrl && !/^https:\/\/\S+$/.test(logoUrl)) return 'The logo must be an https:// web address.';
  const email = str(d.sender?.email, 120);
  if (email && !EMAIL_RE.test(email)) return 'The sender email is not an email address.';
  const gstin = str(d.sender?.gstin, 15).toUpperCase();
  if (gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) return 'The GSTIN should be 15 letters and digits.';
  const r = d.recipient ?? {};
  return {
    name,
    object,
    sample: str(d.sample, 40) || 'classic',
    style: d.style === 'modern' || d.style === 'compact' ? d.style : 'classic',
    accent: /^#[0-9a-f]{6}$/i.test(d.accent) ? d.accent : '#111827',
    font: d.font === 'serif' || d.font === 'mono' ? d.font : 'sans',
    logoUrl: logoUrl || undefined,
    footer: str(d.footer, 600) || undefined,
    signatory: str(d.signatory, 80) || undefined,
    sender: {
      name: str(d.sender?.name, 120) || undefined,
      address: str(d.sender?.address, 400) || undefined,
      gstin: gstin || undefined,
      phone: str(d.sender?.phone, 30) || undefined,
      email: email || undefined,
    },
    recipient: { label: str(r.label, 40) || undefined, showContact: r.showContact !== false, showGstin: r.showGstin !== false, showShipTo: r.showShipTo !== false },
  };
}

/**
 * Saves the template: over `id` when given and `asNew` is false, else as a new template ("Save as").
 * `activate` makes it the one every document of this kind prints with.
 */
export async function saveDocTemplate(object: string, draft: DocDraft, opts: { id?: string; asNew: boolean; name: string; activate: boolean }): Promise<TemplateResult> {
  const { cu, error } = await docAdmin(object);
  if (error) return { ok: false, error };
  const t = clean(object, draft, str(opts.name, 60));
  if (typeof t === 'string') return { ok: false, error: t };
  const existing = cu.org.settings?.documents?.templates ?? [];
  const id = !opts.asNew && opts.id && existing.some((x) => x.id === opts.id && x.object === object) ? opts.id : randomUUID();
  if (existing.some((x) => x.object === object && x.id !== id && x.name.toLowerCase() === t.name.toLowerCase())) return { ok: false, error: `There is already a template called “${t.name}”.` };
  if (existing.length >= 60 && !existing.some((x) => x.id === id)) return { ok: false, error: 'You have 60 templates already. Delete one you no longer use.' };
  const saved: SavedDocTemplate = { ...t, id, updatedAt: new Date().toISOString() };
  await patchDocuments(cu.org.id, (d) => ({
    ...d,
    templates: [...(d.templates ?? []).filter((x) => x.id !== id), saved],
    active: opts.activate ? { ...(d.active ?? {}), [object]: id } : d.active,
  }));
  const before = existing.find((x) => x.id === id);
  await audit(cu, {
    category: 'settings',
    action: 'doc-template.saved',
    summary: `${before ? 'Updated' : 'Created'} ${docLabel(object)} template "${t.name}"${opts.activate ? ' and made it active' : ''}`,
    href: `/setup/objects/${object}/templates`,
    details: before ? changes({ ...before }, { ...saved }, ['name', 'sample', 'style', 'accent', 'font', 'logoUrl', 'footer', 'signatory', 'sender', 'recipient']) : { sample: saved.sample, style: saved.style },
  });
  revalidatePath(`/setup/objects/${object}/templates`);
  return { ok: true, id, message: opts.activate ? `Saved. Every new print uses “${t.name}”.` : `Saved “${t.name}”.` };
}

/** Makes a saved template the one this document prints with; '' goes back to the standard look. */
export async function setActiveDocTemplate(object: string, id: string): Promise<TemplateResult> {
  const { cu, error } = await docAdmin(object);
  if (error) return { ok: false, error };
  if (id && !(cu.org.settings?.documents?.templates ?? []).some((x) => x.id === id && x.object === object)) return { ok: false, error: 'That template no longer exists.' };
  await patchDocuments(cu.org.id, (d) => {
    const active = { ...(d.active ?? {}) };
    if (id) active[object] = id;
    else delete active[object];
    return { ...d, active };
  });
  const name = (cu.org.settings?.documents?.templates ?? []).find((x) => x.id === id)?.name;
  await audit(cu, { category: 'settings', action: 'doc-template.activated', summary: name ? `Made "${name}" the active ${docLabel(object)} template` : `Went back to the standard ${docLabel(object)} template`, href: `/setup/objects/${object}/templates` });
  revalidatePath(`/setup/objects/${object}/templates`);
  return { ok: true };
}

export async function deleteDocTemplate(object: string, id: string): Promise<TemplateResult> {
  const { cu, error } = await docAdmin(object);
  if (error) return { ok: false, error };
  await patchDocuments(cu.org.id, (d) => {
    const active = { ...(d.active ?? {}) };
    if (active[object] === id) delete active[object];
    return { ...d, templates: (d.templates ?? []).filter((x) => !(x.id === id && x.object === object)), active };
  });
  const gone = (cu.org.settings?.documents?.templates ?? []).find((x) => x.id === id && x.object === object);
  if (gone) await audit(cu, { category: 'settings', action: 'doc-template.deleted', summary: `Deleted ${docLabel(object)} template "${gone.name}"`, href: null });
  revalidatePath(`/setup/objects/${object}/templates`);
  return { ok: true };
}

/** Copies a ready-made email template into the workspace's Email Templates. */
export async function addEmailTemplate(object: string, key: string): Promise<TemplateResult> {
  const cu = await requireSetupAccess();
  if (!hasSystemPermission(cu, 'customizeApplication') && !hasSystemPermission(cu, 'manageEmailTemplates')) return { ok: false, error: "You don't have permission to manage email templates." };
  const s = (EMAIL_SAMPLES[object] ?? []).find((x) => x.key === key);
  if (!s) return { ok: false, error: 'That template is not available.' };
  try {
    const r = await saveRecord(cu, 'EmailTemplate', null, {
      name: s.name,
      relatedObject: object,
      sendOn: 'Manually',
      subject: s.subject,
      body: s.body,
      sendTo: s.sendTo,
      cc: s.ccOwner ? '{{ownerId.email}}' : undefined,
      isActive: true,
    });
    await audit(cu, { category: 'settings', action: 'email-template.added', summary: `Added ready-made email template "${s.name}" for ${docLabel(object)}`, href: `/setup/objects/${object}/templates`, details: { key, recordId: r.id } });
    revalidatePath(`/setup/objects/${object}/templates`);
    return { ok: true, id: r.id, message: `Added “${s.name}”.` };
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: e.message };
    throw e;
  }
}
