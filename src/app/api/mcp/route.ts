/**
 * Model Context Protocol server (Streamable HTTP, stateless JSON responses) so AI assistants such as
 * Claude can work with this workspace's data. Authenticates with an API key from Settings →
 * Integrations (`Authorization: Bearer vnr_…`) and acts as that key's user: object, field and sharing
 * permissions apply to every read and write, exactly as in the app. Records can't be deleted here.
 */
import { NextResponse } from 'next/server';
import { apiUser } from '@/lib/crm/api-auth';
import { AccessError, fieldAccess, objectAccess } from '@/lib/data/access';
import { getRecord, listRecords, RecordError, saveRecord, type RecordView } from '@/lib/data/records';
import type { FilterCondition } from '@/lib/db/schema';
import { gstSummary, ledgerMovements } from '@/lib/finance/statements';
import { describeObject } from '@/lib/metadata/describe';
import { listObjects } from '@/lib/metadata/queries';
import { reportError } from '@/lib/ops/report';

type CU = NonNullable<Awaited<ReturnType<typeof apiUser>>>;
type Json = Record<string, unknown>;

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SAFE = /^[A-Za-z0-9_]+$/;
const OPERATORS = ['equals', 'notEquals', 'contains', 'startsWith', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual', 'isBlank', 'isNotBlank'];
const DAY = { type: 'string', description: 'Date as YYYY-MM-DD' };

const TOOLS = [
  {
    name: 'list_objects',
    description: 'Lists the kinds of records (objects) you can read, e.g. Customer, Invoice, Deal, Ticket, with their API names. Call describe_object for an object’s fields.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'describe_object',
    description: 'Fields of an object you can read: API name, label, type, dropdown values and linked object.',
    inputSchema: { type: 'object', properties: { object: { type: 'string', description: 'Object API name, e.g. Invoice' } }, required: ['object'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'search_records',
    description: 'Finds records of an object by name and field filters. Returns up to 50 records with their field values.',
    inputSchema: {
      type: 'object',
      properties: {
        object: { type: 'string' },
        query: { type: 'string', description: 'Text to look for in the record name' },
        filters: {
          type: 'array',
          items: { type: 'object', properties: { field: { type: 'string' }, operator: { type: 'string', enum: OPERATORS }, value: { type: 'string' } }, required: ['field', 'operator'] },
        },
        sort: { type: 'string', description: 'Field to sort by (default: last updated)' },
        direction: { type: 'string', enum: ['asc', 'desc'] },
        limit: { type: 'number', minimum: 1, maximum: 50 },
      },
      required: ['object'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_record',
    description: 'One record with all the fields you can see, including totals and formulas.',
    inputSchema: { type: 'object', properties: { object: { type: 'string' }, id: { type: 'string' } }, required: ['object', 'id'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'create_record',
    description: 'Creates a record. Values are field API names → values; links take the linked record’s id. Validation rules and automations run as in the app.',
    inputSchema: { type: 'object', properties: { object: { type: 'string' }, values: { type: 'object' } }, required: ['object', 'values'] },
  },
  {
    name: 'update_record',
    description: 'Changes fields on a record. Only the fields given change.',
    inputSchema: { type: 'object', properties: { object: { type: 'string' }, id: { type: 'string' }, values: { type: 'object' } }, required: ['object', 'id', 'values'] },
  },
  {
    name: 'financial_statement',
    description: 'Trial balance, profit and loss, or GST summary for a period, from the books. Needs access to ledger accounts.',
    inputSchema: {
      type: 'object',
      properties: { statement: { type: 'string', enum: ['trial_balance', 'profit_and_loss', 'gst_summary'] }, from: DAY, to: DAY, basis: { type: 'string', enum: ['accrual', 'cash'] } },
      required: ['statement', 'from', 'to'],
    },
    annotations: { readOnlyHint: true },
  },
];

class ToolError extends Error {}

const record = (r: RecordView) => ({ id: r.id, object: r.objectApiName, ...r.values, _linkedNames: r.refNames });
const obj = (args: Json) => {
  const o = String(args.object ?? '');
  if (!SAFE.test(o)) throw new ToolError('Give the object API name, e.g. Invoice');
  return o;
};
const values = (v: unknown) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ToolError('values must be an object of field API names → values');
  return v as Json;
};
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

async function callTool(cu: CU, name: string, args: Json): Promise<unknown> {
  switch (name) {
    case 'list_objects': {
      const all = await listObjects(cu.org.id);
      return all.filter((o) => objectAccess(cu, o.apiName).read).map((o) => ({ apiName: o.apiName, label: o.label, pluralLabel: o.pluralLabel, description: o.description }));
    }
    case 'describe_object': {
      const api = obj(args);
      const o = await describeObject(cu.org.id, api);
      if (!o || !objectAccess(cu, api).read) throw new ToolError(`No object ${api} you can read`);
      const a = objectAccess(cu, api);
      return {
        apiName: o.apiName,
        label: o.label,
        access: { create: Boolean(a.create), edit: Boolean(a.edit) },
        fields: o.fields
          .filter((f) => fieldAccess(cu, api, f.apiName).read)
          .map((f) => ({
            apiName: f.apiName,
            label: f.label,
            type: f.type,
            required: f.required || undefined,
            editable: fieldAccess(cu, api, f.apiName).edit && f.type !== 'formula' && f.type !== 'rollup' ? undefined : false,
            values: f.settings.values?.filter((v) => v.isActive !== false).map((v) => v.value),
            linksTo: f.settings.referenceTo,
            help: f.helpText || undefined,
          })),
      };
    }
    case 'search_records': {
      const api = obj(args);
      const filters: FilterCondition[] = [];
      for (const f of Array.isArray(args.filters) ? (args.filters as Json[]) : []) {
        if (!SAFE.test(String(f.field)) || !OPERATORS.includes(String(f.operator))) throw new ToolError(`Bad filter ${JSON.stringify(f)}`);
        filters.push({ field: String(f.field), operator: f.operator as FilterCondition['operator'], value: String(f.value ?? '') });
      }
      const sort = typeof args.sort === 'string' && SAFE.test(args.sort) ? args.sort : 'updatedAt';
      const r = await listRecords(cu, api, { search: typeof args.query === 'string' ? args.query : undefined, filters, sortField: sort, sortDir: args.direction === 'asc' ? 'asc' : 'desc', pageSize: Math.min(50, Math.max(1, Number(args.limit) || 20)) });
      return { total: r.total, records: r.records.map(record) };
    }
    case 'get_record':
      return record((await getRecord(cu, obj(args), String(args.id ?? ''))).record);
    case 'create_record': {
      const api = obj(args);
      const { id } = await saveRecord(cu, api, null, values(args.values), { channel: 'api' });
      return record((await getRecord(cu, api, id)).record);
    }
    case 'update_record': {
      const api = obj(args);
      const { id } = await saveRecord(cu, api, String(args.id ?? ''), values(args.values), { channel: 'api' });
      return record((await getRecord(cu, api, id)).record);
    }
    case 'financial_statement': {
      if (!objectAccess(cu, 'LedgerAccount').read || !objectAccess(cu, 'JournalLine').read) throw new ToolError('You don’t have access to the books');
      if (!isDay(args.from) || !isDay(args.to)) throw new ToolError('Give from and to as YYYY-MM-DD');
      if (args.statement === 'gst_summary') {
        const g = await gstSummary(cu, args.from, args.to, args.basis === 'cash' ? 'cash' : 'accrual');
        return { totals: g.totals, outward: g.outward, creditNotes: g.credits, reverseCharge: g.reverse, inward: g.inward, gstr3bBoxes: g.boxes };
      }
      const rows = (await ledgerMovements(cu, args.from, args.to)).filter((r) => r.opening || r.debit || r.credit);
      if (args.statement === 'profit_and_loss') {
        const pl = rows.filter((r) => r.group === 'Income' || r.group === 'Expenses').map((r) => ({ code: r.code, name: r.name, group: r.group, amount: r.group === 'Income' ? r.credit - r.debit : r.debit - r.credit }));
        const income = pl.filter((r) => r.group === 'Income').reduce((s, r) => s + r.amount, 0);
        const expenses = pl.filter((r) => r.group === 'Expenses').reduce((s, r) => s + r.amount, 0);
        return { accounts: pl, income, expenses, netProfit: income - expenses };
      }
      return { accounts: rows };
    }
  }
  throw new ToolError(`Unknown tool ${name}`);
}

const reply = (id: unknown, result: unknown) => ({ jsonrpc: '2.0', id, result });
const fail = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function handle(cu: CU, msg: Json): Promise<Json | null> {
  const { id, method } = msg;
  const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Json;
  if (id === undefined) return null; // a notification, e.g. notifications/initialized
  switch (method) {
    case 'initialize': {
      const asked = String(params.protocolVersion ?? '');
      return reply(id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'vinnora', title: `Vinnora · ${cu.org.name}`, version: '1.0.0' },
        instructions: `You are connected to ${cu.org.name}'s business data as ${cu.user.name}. Amounts are in Indian rupees unless a currency is given. Use list_objects and describe_object before searching or writing.`,
      });
    }
    case 'ping':
      return reply(id, {});
    case 'tools/list':
      return reply(id, { tools: TOOLS });
    case 'tools/call': {
      const name = String(params.name ?? '');
      const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Json;
      try {
        const out = await callTool(cu, name, args);
        return reply(id, { content: [{ type: 'text', text: JSON.stringify(out, null, 1) }], structuredContent: Array.isArray(out) ? { items: out } : out });
      } catch (e) {
        const known = e instanceof ToolError || e instanceof RecordError || e instanceof AccessError;
        if (!known) reportError('mcp', e, name);
        const extra = e instanceof RecordError && Object.keys(e.fieldErrors).length ? ` ${JSON.stringify(e.fieldErrors)}` : '';
        return reply(id, { isError: true, content: [{ type: 'text', text: known ? `${(e as Error).message}${extra}` : 'Something went wrong' }] });
      }
    }
  }
  return fail(id, -32601, `Method not found: ${String(method)}`);
}

export async function POST(req: Request) {
  const cu = await apiUser(req);
  if (!cu) {
    return NextResponse.json(fail(null, -32001, 'Missing or invalid API key. Send it as: Authorization: Bearer vnr_…'), { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(fail(null, -32700, 'Parse error'), { status: 400 });
  }
  const batch = Array.isArray(body);
  const msgs = (batch ? body : [body]) as Json[];
  const out: Json[] = [];
  for (const m of msgs) {
    if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0') {
      out.push(fail(null, -32600, 'Invalid request'));
      continue;
    }
    const r = await handle(cu, m);
    if (r) out.push(r);
  }
  if (!out.length) return new Response(null, { status: 202 });
  return NextResponse.json(batch ? out : out[0]);
}

/** No server-sent stream: every answer comes back on the POST. */
export function GET() {
  return new Response('Use POST', { status: 405, headers: { Allow: 'POST' } });
}
