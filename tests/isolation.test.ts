/** One workspace never reads, changes or links to another's records, whichever door it tries. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { GET as exportRecords } from '@/app/api/records/export/route';
import { GET as openFile } from '@/app/api/files/[id]/route';
import { GET as lookup } from '@/app/api/lookup/route';
import { POST as mcp } from '@/app/api/mcp/route';
import * as v1 from '@/app/api/v1/objects/[object]/[id]/route';
import { GET as v1List } from '@/app/api/v1/objects/[object]/route';
import { apiKeys, recordFiles } from '@/lib/db/schema';
import { deleteRecord, getRecord, listAllRecords, listRecords, searchRecords } from '@/lib/data/records';
import { describeObject } from '@/lib/metadata/describe';
import { errorsOf, issuedInvoice, save, stored, workspace } from './helpers';

const signedIn = vi.hoisted(() => ({ cu: null as unknown }));
vi.mock('@/lib/auth/current', async (original) => ({ ...(await original<object>()), requireUser: async () => signedIn.cu, getCurrentUser: async () => signedIn.cu }));

const KEY = 'vnr_isolation_test_key_of_the_other_workspace';
let mine: Awaited<ReturnType<typeof workspace>>;
let theirs: Awaited<ReturnType<typeof workspace>>;
let customer = '';
let invoice = '';
let file = '';

const url = (path: string) => Object.assign(new Request(`http://localhost${path}`, { headers: { authorization: `Bearer ${KEY}` } }), { nextUrl: new URL(`http://localhost${path}`) }) as never;
const params = <T>(p: T) => ({ params: Promise.resolve(p) }) as never;
const secret = /Secret Traders/;

beforeAll(async () => {
  mine = await workspace();
  theirs = await workspace();
  customer = await save(mine.admin, 'Customer', null, { name: 'Secret Traders', billingState: 'Karnataka' });
  const product = await save(mine.admin, 'Product', null, { name: 'Secret Product', gstRate: '18' });
  invoice = await issuedInvoice(mine.admin, customer, product);
  const obj = (await describeObject(mine.orgId, 'Customer'))!;
  [{ id: file }] = await mine.db.insert(recordFiles).values({ orgId: mine.orgId, objectId: obj.id, recordId: customer, fileName: 'secret.txt', contentType: 'text/plain', size: 6, content: Buffer.from('secret') }).returning({ id: recordFiles.id });
  await theirs.db.insert(apiKeys).values({ orgId: theirs.orgId, name: 'Test', prefix: KEY.slice(0, 8), keyHash: createHash('sha256').update(KEY).digest('hex'), userId: theirs.admin.user.id });
  signedIn.cu = theirs.admin;
});

describe('another workspace’s administrator', () => {
  it('finds nothing in lists, searches and exports', async () => {
    for (const object of ['Customer', 'Invoice', 'JournalEntry', 'JournalLine']) {
      const ids = new Set((await listAllRecords(mine.admin, object)).records.map((r) => r.id));
      expect(ids.size, object).toBeGreaterThan(0);
      expect((await listAllRecords(theirs.admin, object)).records.filter((r) => ids.has(r.id)), object).toEqual([]);
    }
    expect((await listRecords(theirs.admin, 'Customer', { search: 'Secret' })).total).toBe(0);
    expect(await searchRecords(theirs.admin, 'Customer', 'Secret')).toEqual([]);
    expect(await (await lookup(url('/api/lookup?object=Customer&q=Secret'))).text()).not.toMatch(secret);
    expect(await (await exportRecords(url('/api/records/export?object=Customer&fields=name'))).text()).not.toMatch(secret);
  });

  it('cannot open, change, delete or link to a record by its id', async () => {
    await expect(getRecord(theirs.admin, 'Customer', customer)).rejects.toMatchObject({ status: 404 });
    await expect(getRecord(theirs.admin, 'Invoice', invoice)).rejects.toMatchObject({ status: 404 });
    await errorsOf(save(theirs.admin, 'Customer', customer, { name: 'Taken over' }));
    await errorsOf(deleteRecord(theirs.admin, 'Customer', customer));
    await errorsOf(save(theirs.admin, 'Contact', null, { firstName: 'A', lastName: 'B', customer }));
    expect((await getRecord(mine.admin, 'Customer', customer)).record.values.name).toBe('Secret Traders');
    expect(await stored(mine.orgId, 'Invoice', invoice)).toMatchObject({ status: 'Issued' });
  });

  it('cannot open a file by its id', async () => {
    expect((await openFile(url(`/api/files/${file}`), params({ id: file }))).status).toBe(404);
    signedIn.cu = mine.admin;
    expect(await (await openFile(url(`/api/files/${file}`), params({ id: file }))).text()).toBe('secret');
    signedIn.cu = theirs.admin;
  });

  it('gets nothing through the API or an AI assistant', async () => {
    const at = params({ object: 'Customer', id: customer });
    const list = await v1List(url('/api/v1/objects/Customer'), params({ object: 'Customer' }));
    expect(list.status).toBe(200);
    expect(await list.text()).not.toMatch(secret);
    expect((await v1.GET(url('/'), at)).status).toBe(404);
    expect((await v1.PATCH(new Request('http://localhost/', { method: 'PATCH', headers: { authorization: `Bearer ${KEY}` }, body: '{"name":"Taken over"}' }), at)).status).toBe(404);
    expect((await v1.DELETE(url('/'), at)).status).toBe(404);
    for (const args of [{ name: 'get_record', arguments: { object: 'Customer', id: customer } }, { name: 'search_records', arguments: { object: 'Customer', query: 'Secret' } }]) {
      const res = await mcp(new Request('http://localhost/api/mcp', { method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: args }) }));
      expect(res.status).toBe(200);
      expect(await res.text()).not.toMatch(secret);
    }
    expect((await getRecord(mine.admin, 'Customer', customer)).record.values.name).toBe('Secret Traders');
  });
});
