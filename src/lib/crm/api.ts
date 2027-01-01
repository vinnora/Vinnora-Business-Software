/** Shared plumbing for the REST API under /api/v1. Server-only. */
import { NextResponse } from 'next/server';
import { AccessError } from '@/lib/data/access';
import { DuplicateError, RecordError, type RecordView } from '@/lib/data/records';
import { reportError } from '@/lib/ops/report';
import { apiUser } from './api-auth';

export type ApiUser = NonNullable<Awaited<ReturnType<typeof apiUser>>>;

export const SAFE_NAME = /^[A-Za-z0-9_]+$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const apiError = (status: number, message: string, extra: Record<string, unknown> = {}) => NextResponse.json({ error: { message, ...extra } }, { status });

/** Authenticate, run, and turn record errors into JSON responses. */
export async function withApi(req: Request, fn: (cu: ApiUser) => Promise<Response>): Promise<Response> {
  const cu = await apiUser(req);
  if (!cu) return apiError(401, 'Missing or invalid API key. Send it as: Authorization: Bearer vnr_…');
  try {
    return await fn(cu);
  } catch (e) {
    if (e instanceof DuplicateError) return apiError(409, e.message, { duplicates: e.duplicates.map((d) => ({ id: d.id, name: d.name })) });
    if (e instanceof RecordError) return apiError(e.status, e.message, Object.keys(e.fieldErrors).length ? { fields: e.fieldErrors } : {});
    if (e instanceof AccessError) return apiError(403, e.message);
    reportError('api', e);
    return apiError(500, 'Something went wrong');
  }
}

export const recordJson = (r: RecordView) => ({ id: r.id, object: r.objectApiName, ...r.values, _names: r.refNames });

export async function jsonBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
