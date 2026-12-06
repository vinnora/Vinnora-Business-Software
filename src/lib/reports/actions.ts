'use server';

import { and, eq } from 'drizzle-orm';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { RecordError } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { reports } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';
import { canEditItem, canManageShared, getReportForUser, normalizeDefinition, ReportError, reportFields, runReport } from './engine';
import type { ReportDefinition, ReportResult } from './types';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function run<T extends object>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    if (e instanceof ReportError || e instanceof RecordError) return { ok: false, error: e.message };
    throw e;
  }
}

const clean = (s: unknown, max = 255) => (typeof s === 'string' ? s.trim().slice(0, max) : '');

async function loadObject(apiName: string) {
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, apiName);
  if (!obj || !objectAccess(cu, obj.apiName).read) throw new ReportError('You don’t have access to this object');
  return { cu, obj };
}

/** Run an unsaved definition (builder preview). */
export async function previewReport(objectApi: string, input: Partial<ReportDefinition>): Promise<Result<{ result: ReportResult; definition: ReportDefinition }>> {
  return run(async () => {
    const { cu, obj } = await loadObject(objectApi);
    const definition = normalizeDefinition(reportFields(cu, obj), input);
    return { result: await runReport(cu, obj, definition), definition };
  });
}

export interface SaveReportInput extends Partial<ReportDefinition> {
  name: string;
  description?: string;
  /** Visible to everyone (needs Manage Public Reports). */
  shared: boolean;
}

/** Create (id null) or update a report. `saveAs` makes a copy owned by the user. */
export async function saveReport(objectApi: string, id: string | null, input: SaveReportInput): Promise<Result<{ id: string }>> {
  return run(async () => {
    const { cu, obj } = await loadObject(objectApi);
    if (!obj.allowReports) throw new ReportError(`Reports are turned off for ${obj.pluralLabel}`);
    const name = clean(input.name, 120);
    if (!name) throw new ReportError('Name the report');
    if (input.shared && !canManageShared(cu)) throw new ReportError('You need “Manage Public Reports” to share reports');
    const def = normalizeDefinition(reportFields(cu, obj), input);
    const values = {
      name,
      description: clean(input.description, 500) || null,
      format: def.format,
      scope: def.scope,
      filters: def.filters,
      columns: def.columns,
      groupRows: def.groupRows,
      groupColumns: def.groupColumns,
      aggregates: def.aggregates,
      sortField: def.sortField ?? null,
      sortDir: def.sortDir,
      chart: def.chart,
      ownerId: input.shared ? null : cu.user.id,
      updatedAt: new Date(),
    };
    const db = await getDb();
    if (id) {
      const found = await getReportForUser(cu, id);
      if (!found || found.obj.id !== obj.id) throw new ReportError('Report not found');
      if (!canEditItem(cu, found.row)) throw new ReportError('You can only change your own reports');
      await db.update(reports).set(values).where(eq(reports.id, id));
      return { id };
    }
    const [row] = await db
      .insert(reports)
      .values({ ...values, orgId: cu.org.id, objectId: obj.id, createdById: cu.user.id })
      .returning({ id: reports.id });
    return { id: row.id };
  });
}

export async function deleteReport(id: string): Promise<Result> {
  return run(async () => {
    const cu = await requireUser();
    const found = await getReportForUser(cu, id);
    if (!found) throw new ReportError('Report not found');
    if (!canEditItem(cu, found.row)) throw new ReportError('You can only delete your own reports');
    const db = await getDb();
    await db.delete(reports).where(and(eq(reports.id, id), eq(reports.orgId, cu.org.id)));
    return {};
  });
}
