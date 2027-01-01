'use server';

/** For the component builder: an object's fields, and a component worked out as it is being made. */
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { describeObject } from '@/lib/metadata/describe';
import type { ReportField } from '@/lib/reports/types';
import { componentFields, runComponent, type ComponentResult } from './engine';
import { normalizeComponent, type DashboardComponent } from './types';

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };
const API = /^[A-Za-z0-9_]{1,80}$/;

export async function fieldsForComponent(object: string): Promise<Result<{ fields: ReportField[] }>> {
  const cu = await requireUser();
  if (!API.test(object)) return { ok: false, error: 'Invalid request' };
  const obj = await describeObject(cu.org.id, object);
  if (!obj || !objectAccess(cu, obj.apiName).read) return { ok: false, error: "You don't have access to these records" };
  return { ok: true, fields: componentFields(cu, obj) };
}

/** The component as it will be saved (made consistent with its view), and its figures. */
export async function previewComponent(input: Partial<DashboardComponent>): Promise<Result<{ component: DashboardComponent; result: ComponentResult }>> {
  const cu = await requireUser();
  if (!API.test(String(input.object))) return { ok: false, error: 'Choose what to measure' };
  const obj = await describeObject(cu.org.id, String(input.object));
  if (!obj || !objectAccess(cu, obj.apiName).read) return { ok: false, error: "You don't have access to these records" };
  const component = normalizeComponent(input, componentFields(cu, obj));
  if (!component) return { ok: false, error: 'This component is not complete' };
  return { ok: true, component, result: await runComponent(cu, component) };
}
