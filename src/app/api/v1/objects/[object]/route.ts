import { NextResponse } from 'next/server';
import { apiError, jsonBody, recordJson, SAFE_NAME, withApi } from '@/lib/crm/api';
import { once } from '@/lib/data/once';
import { getRecord, listRecords } from '@/lib/data/records';
import { saveWithLines } from '@/lib/data/with-lines';
import type { FilterCondition } from '@/lib/db/schema';

const OPERATORS = new Set(['equals', 'notEquals', 'contains', 'startsWith', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual', 'isBlank', 'isNotBlank']);

/**
 * GET /api/v1/objects/{object}?page=1&pageSize=50&search=…&sort=field&dir=asc&where[field]=value&where[field][operator]=value
 * Lists records the key's user can see.
 */
export async function GET(req: Request, ctx: RouteContext<'/api/v1/objects/[object]'>) {
  const { object } = await ctx.params;
  return withApi(req, async (cu) => {
    if (!SAFE_NAME.test(object)) return apiError(404, 'Unknown object');
    const q = new URL(req.url).searchParams;
    const filters: FilterCondition[] = [];
    for (const [k, value] of q) {
      const m = /^where\[([A-Za-z0-9_]+)\](?:\[([A-Za-z]+)\])?$/.exec(k);
      if (!m) continue;
      const operator = (m[2] || 'equals') as FilterCondition['operator'];
      if (!OPERATORS.has(operator)) return apiError(400, `Unknown operator "${m[2]}"`);
      filters.push({ field: m[1], operator, value });
    }
    const sort = q.get('sort') || 'updatedAt';
    const r = await listRecords(cu, object, {
      page: Number(q.get('page')) || 1,
      pageSize: Math.min(Number(q.get('pageSize')) || 50, 200),
      search: q.get('search') || undefined,
      sortField: SAFE_NAME.test(sort) ? sort : 'updatedAt',
      sortDir: q.get('dir') === 'asc' ? 'asc' : 'desc',
      filters,
    });
    return NextResponse.json({ records: r.records.map(recordJson), page: r.page, pageSize: r.pageSize, total: r.total, hasMore: r.page * r.pageSize < r.total });
  });
}

/**
 * POST /api/v1/objects/{object} with a JSON body of field values. Add ?allowDuplicates=true to save past
 * duplicate warnings. With an Idempotency-Key header, a repeat of a request that went through returns its
 * record instead of making another. Quotations, sales orders, invoices, purchase orders and journal
 * entries take their lines in the same request: {"customer": …, "status": "Issued", "lines": [{…}]}.
 */
export async function POST(req: Request, ctx: RouteContext<'/api/v1/objects/[object]'>) {
  const { object } = await ctx.params;
  return withApi(req, async (cu) => {
    if (!SAFE_NAME.test(object)) return apiError(404, 'Unknown object');
    const body = await jsonBody(req);
    if (!body) return apiError(400, 'Send the record as a JSON object');
    const allowDuplicates = new URL(req.url).searchParams.get('allowDuplicates') === 'true';
    const key = req.headers.get('idempotency-key');
    if (key && key.length > 200) return apiError(400, 'The Idempotency-Key can be up to 200 characters');
    const { id } = await once(cu, key && `api:${key}`, `create ${object}`, body, async () => ({ ok: true as const, id: await saveWithLines(cu, object, body, { channel: 'api', allowDuplicates }) }));
    return NextResponse.json({ record: recordJson((await getRecord(cu, object, id)).record) }, { status: 201 });
  });
}
