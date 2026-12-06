import { NextResponse } from 'next/server';
import { apiError, jsonBody, recordJson, SAFE_NAME, UUID_RE, withApi } from '@/lib/crm/api';
import { deleteRecord, getRecord, saveRecord } from '@/lib/data/records';

type Ctx = RouteContext<'/api/v1/objects/[object]/[id]'>;

const bad = (object: string, id: string) => (!SAFE_NAME.test(object) ? apiError(404, 'Unknown object') : !UUID_RE.test(id) ? apiError(404, 'Record not found') : null);

/** GET /api/v1/objects/{object}/{id} */
export async function GET(req: Request, ctx: Ctx) {
  const { object, id } = await ctx.params;
  return withApi(req, async (cu) => bad(object, id) ?? NextResponse.json({ record: recordJson((await getRecord(cu, object, id)).record) }));
}

/** PATCH /api/v1/objects/{object}/{id} with the fields to change. */
export async function PATCH(req: Request, ctx: Ctx) {
  const { object, id } = await ctx.params;
  return withApi(req, async (cu) => {
    const e = bad(object, id);
    if (e) return e;
    const body = await jsonBody(req);
    if (!body) return apiError(400, 'Send the changes as a JSON object');
    const allowDuplicates = new URL(req.url).searchParams.get('allowDuplicates') === 'true';
    await saveRecord(cu, object, id, body, { channel: 'api', allowDuplicates });
    return NextResponse.json({ record: recordJson((await getRecord(cu, object, id)).record) });
  });
}

/** DELETE /api/v1/objects/{object}/{id} — moves the record to the recycle bin. */
export async function DELETE(req: Request, ctx: Ctx) {
  const { object, id } = await ctx.params;
  return withApi(req, async (cu) => {
    const e = bad(object, id);
    if (e) return e;
    await deleteRecord(cu, object, id);
    return NextResponse.json({ deleted: true, id });
  });
}
