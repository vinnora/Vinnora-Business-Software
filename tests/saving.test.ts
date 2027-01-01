import { beforeAll, describe, expect, it } from 'vitest';
import { patchData } from '@/lib/finance/system';
import { ConflictError } from '@/lib/data/records';
import { formFields, keepChanges } from '@/lib/data/form-diff';
import { errorsOf, save, stored, values, workspace } from './helpers';

let w: Awaited<ReturnType<typeof workspace>>;
beforeAll(async () => void (w = await workspace()));

describe('two people saving the same record', () => {
  it('keeps both changes when they save at the same moment', async () => {
    const id = await save(w.admin, 'Customer', null, { name: 'Acme' });
    const other = await w.person('Standard User');
    for (let i = 0; i < 5; i++) {
      const phone = `+91 98765 4321${i}`;
      await Promise.all([save(w.admin, 'Customer', id, { phone }), save(other, 'Customer', id, { website: `https://acme${i}.in` })]);
      const v = await values(w.admin, 'Customer', id);
      expect([v.phone, v.website]).toEqual([phone, `https://acme${i}.in`]);
    }
  });

  it('refuses a change to a field someone else changed since the form was opened', async () => {
    const id = await save(w.admin, 'Customer', null, { name: 'Beta', phone: '9876543210' });
    const asha = await w.person('Standard User', 'Asha');
    await save(asha, 'Customer', id, { phone: '9876500000' });
    const attempt = save(w.admin, 'Customer', id, { phone: '9876511111' }, { was: { phone: '+91 98765 43210' } });
    const e = (await attempt.catch((x) => x)) as ConflictError;
    expect(e).toBeInstanceOf(ConflictError);
    expect(e.message).toContain('Asha');
    expect(e.fieldErrors.phone).toContain('+91 98765 00000');
    expect((await values(w.admin, 'Customer', id)).phone).toBe('+91 98765 00000');
    // Saving again after seeing it is a choice.
    await save(w.admin, 'Customer', id, { phone: '9876511111' }, { was: { phone: e.theirs.phone[0] } });
    expect((await values(w.admin, 'Customer', id)).phone).toBe('+91 98765 11111');
  });

  it('does not report a clash when nothing changed, and dates compare as the form shows them', async () => {
    const id = await save(w.admin, 'Meeting', null, { name: 'Visit', startAt: '2026-12-01T10:30', endAt: '2026-12-01T12:30' });
    await save(w.admin, 'Meeting', id, { startAt: '2026-12-01T11:30' }, { was: { startAt: '2026-12-01T10:30' } });
    expect((await values(w.admin, 'Meeting', id)).startAt).toBe('2026-12-01T06:00:00.000Z');
  });
});

describe('the record form', () => {
  it('sends only what was changed', () => {
    const was = { phone: ['1'], website: ['a'], isActive: ['true'], tags: ['', 'x'] };
    const fd = new FormData();
    fd.append('object', 'Customer');
    fd.append('f:phone', '2');
    fd.append('f:website', 'a');
    fd.append('cb:isActive', '1'); // unticked
    fd.append('multi:tags', '1');
    fd.append('f:tags', '');
    fd.append('f:tags', 'x');
    keepChanges(fd, was);
    expect([...fd.keys()].sort()).toEqual(['cb:isActive', 'f:phone', 'object', 'was:isActive', 'was:phone']);
    expect(formFields(fd)).toEqual({ phone: ['2'], isActive: [] });
  });
});

describe('values kept beside the fields', () => {
  it('survive an edit', async () => {
    const id = await save(w.admin, 'Employee', null, { firstName: 'Ravi', lastName: 'K' });
    await patchData(w.orgId, id, { kioskPin: 'hash', _secret: 'enc' });
    await save(w.admin, 'Employee', id, { designation: 'Fitter' });
    expect(await stored(w.orgId, 'Employee', id)).toMatchObject({ kioskPin: 'hash', _secret: 'enc', designation: 'Fitter' });
  });

  it('a cleared field is really cleared', async () => {
    const id = await save(w.admin, 'Customer', null, { name: 'Gamma', website: 'gamma.in' });
    await save(w.admin, 'Customer', id, { website: '' });
    expect(await stored(w.orgId, 'Customer', id)).not.toHaveProperty('website');
    expect(await errorsOf(save(w.admin, 'Customer', id, { name: '' }))).toHaveProperty('name');
  });
});
