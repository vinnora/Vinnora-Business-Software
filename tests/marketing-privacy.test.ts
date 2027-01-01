import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { auditEvents, profiles } from '@/lib/db/schema';
import { decryptValue } from '@/lib/data/crypto';
import { userContext } from '@/lib/auth/current';
import { patchData, rawRecord, type CU } from '@/lib/finance/system';
import { filterFields, matchFilter } from '@/lib/marketing/audience';
import { fill, insertRows, personOf } from '@/lib/marketing/common';
import { advance, enrol } from '@/lib/marketing/journeys';
import { errorsOf, save, stored, workspace } from './helpers';

let w: Awaited<ReturnType<typeof workspace>>;
let user: CU;
let marketer: CU;
let emp: string;
beforeAll(async () => {
  w = await workspace();
  user = await w.person('Standard User');
  marketer = await w.person('Marketing Manager');
  emp = await save(w.admin, 'Employee', null, { firstName: 'Ravi', lastName: 'K', workEmail: 'ravi@example.test', ctc: 900000, bankAccount: '111122223333', ifsc: 'HDFC0001234' });
});

const step = (cu: CU, journey: string, v: Record<string, unknown>) => save(cu, 'JourneyStep', null, { name: 'S', journey, stepNumber: 1, ...v });
const journeyFor = (cu: CU) => save(cu, 'MarketingJourney', null, { name: `J ${Math.random()}` });
async function run(journey: string, object: string, id: string) {
  const j = (await rawRecord(w.orgId, 'MarketingJourney', journey))!;
  const rec = (await rawRecord(w.orgId, object, id))!;
  const [pid] = await enrol(w.orgId, j, [personOf(object, rec)]);
  await advance(w.admin, j, [(await rawRecord(w.orgId, 'JourneyParticipant', pid))!], 'http://localhost', true);
  return ((await stored(w.orgId, 'JourneyParticipant', pid))._steps as { result: string }[]).map((s) => s.result);
}

describe('journeys', () => {
  it('refuse to save a step that sets bank details, for both roles', async () => {
    for (const cu of [user, marketer]) for (const updateField of ['bankAccount', 'ifsc', 'ctc', '_secret', 'ownerId']) expect(await errorsOf(step(cu, await journeyFor(cu), { action: 'Update Record', updateField, updateValue: '9' }))).toHaveProperty('updateField');
  });

  it('do not run an old step on an employee', async () => {
    const j = await journeyFor(marketer);
    // As it would have been stored before this rule existed.
    await insertRows(w.orgId, 'JourneyStep', [{ name: 'Old', data: { journey: j, stepNumber: 1, action: 'Update Record', updateField: 'bankAccount', updateValue: '999' } }], marketer.user.id);
    expect((await run(j, 'Employee', emp))[0]).toMatch(/^skipped/);
    expect(decryptValue((await stored(w.orgId, 'Employee', emp)).bankAccount)).toBe('111122223333');
  });

  it('change an ordinary field the author may change', async () => {
    const c = await save(w.admin, 'Contact', null, { firstName: 'Meena', lastName: 'S', email: 'meena@example.test' });
    const j = await journeyFor(marketer);
    await step(marketer, j, { action: 'Update Record', updateField: 'designation', updateValue: 'Buyer' });
    expect(await run(j, 'Contact', c)).toEqual(['designation = Buyer']);
    expect((await stored(w.orgId, 'Contact', c)).designation).toBe('Buyer');
  });

  it('do not change a field hidden from the author', async () => {
    const c = await save(w.admin, 'Contact', null, { firstName: 'Lata', lastName: 'S', designation: 'Owner' });
    const j = await journeyFor(marketer);
    await step(marketer, j, { action: 'Update Record', updateField: 'designation', updateValue: 'Changed' });
    const mine = and(eq(profiles.orgId, w.orgId), eq(profiles.name, 'Marketing Manager'));
    const [p] = await w.db.select().from(profiles).where(mine);
    await w.db.update(profiles).set({ fieldPermissions: { ...p.fieldPermissions, Contact: { designation: { read: false, edit: false } } } }).where(mine);
    expect((await run(j, 'Contact', c))[0]).toMatch(/^skipped/);
    expect((await stored(w.orgId, 'Contact', c)).designation).toBe('Owner');
    const now = (await userContext(marketer.user.id, w.orgId))!;
    expect((await filterFields(now, 'Contact')).map((f) => f.path)).not.toContain('designation');
    expect(await errorsOf(save(now, 'SmsCampaign', null, { name: 'x', senderId: 'VINNRA', dltTemplateId: '1', message: 'Hi {{designation}}' }))).toHaveProperty('message');
    await w.db.update(profiles).set({ fieldPermissions: p.fieldPermissions }).where(mine);
  });
});

describe('recipient filters', () => {
  const cond = (field: string) => [{ field, operator: 'greaterThan' as const, value: '1' }];
  it('never match employees, or reach their pay through a linked record', async () => {
    expect(await matchFilter(w.orgId, 'Employee', [])).toEqual([]);
    const course = await save(w.admin, 'Course', null, { name: 'Safety' });
    await insertRows(w.orgId, 'CourseEnrolment', [{ name: 'E', data: { course, employee: emp } }]);
    expect(await matchFilter(w.orgId, 'CourseEnrolment', [])).toHaveLength(1);
    expect(await matchFilter(w.orgId, 'CourseEnrolment', cond('employee.ctc'))).toEqual([]);
    expect((await filterFields(w.admin, 'CourseEnrolment')).filter((f) => f.path.startsWith('employee.'))).toEqual([]);
  });
  it('are refused when saved through the record API', async () => {
    expect(await errorsOf(save(user, 'MarketingFilter', null, { name: 'x', targetObject: 'Employee' }))).toHaveProperty('targetObject');
    expect(await errorsOf(save(user, 'MarketingFilter', null, { name: 'x', targetObject: 'CourseEnrolment', conditions: JSON.stringify(cond('employee.ctc')) }))).toHaveProperty('conditions');
    await save(user, 'MarketingFilter', null, { name: 'ok', targetObject: 'Contact', conditions: JSON.stringify([{ field: 'customer.name', operator: 'contains', value: 'a' }]) });
  });
});

describe('merge fields', () => {
  it('never print salary or bank details', async () => {
    const p = personOf('Employee', (await rawRecord(w.orgId, 'Employee', emp))!);
    expect(fill('{{name}}|{{ctc}}|{{ifsc}}|{{bankAccount}}', p)).toBe('Ravi K|||');
    expect(await errorsOf(save(user, 'EmailCampaign', null, { name: 'x', subject: 'Pay {{ctc}}' }))).toHaveProperty('subject');
  });
});

describe('salary bank details', () => {
  it('are closed to everyone but HR, IFSC included', async () => {
    const fleet = await w.person('Fleet Manager');
    await save(w.admin, 'Employee', emp, { ownerId: fleet.user.id });
    await save(fleet, 'Employee', emp, { ifsc: 'EVIL0000001', designation: 'Driver' });
    expect(await stored(w.orgId, 'Employee', emp)).toMatchObject({ ifsc: 'HDFC0001234', designation: 'Driver' });
  });
  it('leave a note in the audit trail when they change, and only then', async () => {
    const hr = await w.person('HR Manager');
    const notes = async () => (await w.db.select().from(auditEvents).where(and(eq(auditEvents.orgId, w.orgId), eq(auditEvents.action, 'employee.bank-details-changed')))).length;
    const start = await notes();
    await save(hr, 'Employee', emp, { bankAccount: '111122223333' });
    expect(await notes()).toBe(start);
    await save(hr, 'Employee', emp, { bankAccount: '444455556666' });
    expect(await notes()).toBe(start + 1);
    await patchData(w.orgId, emp, {});
  });
});
