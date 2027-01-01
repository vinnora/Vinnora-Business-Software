/** A box that is ticked by default starts ticked on a new record's form: what the form shows is what is saved. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { FieldInput, startValues, type FormField } from '@/components/records/record-form';
import { saveRecordAction } from '@/lib/data/actions';
import { fallbackLayout, formSections } from '@/lib/data/layout-view';
import { quickCreateForm } from '@/lib/data/quick-create-actions';
import { describeObject } from '@/lib/metadata/describe';
import { rawRecords } from '@/lib/finance/system';
import { save, values, workspace } from './helpers';

const signedIn = vi.hoisted(() => ({ cu: null as unknown }));
vi.mock('@/lib/auth/current', async (original) => ({ ...(await original<object>()), requireUser: async () => signedIn.cu, getCurrentUser: async () => signedIn.cu }));

let w: Awaited<ReturnType<typeof workspace>>;
const fieldsOf = async (object: string, isNew: boolean): Promise<FormField[]> => {
  const obj = (await describeObject(w.orgId, object))!;
  return formSections(w.admin, obj, fallbackLayout(obj), isNew).flatMap((s) => s.fields.flat());
};
const ticked = (fields: FormField[], current: Record<string, unknown>, name: string) => {
  const field = fields.find((f) => f.apiName === name)!;
  return renderToStaticMarkup(createElement(FieldInput, { field, value: current[name], onChangeValue: () => {} } as never)).includes('checked=""');
};
/** Sends a new record's form as the browser does: a ticked box has a value, an unticked one only its marker. */
async function send(object: string, more: Record<string, string>, change: Record<string, boolean> = {}) {
  const fields = await fieldsOf(object, true);
  const current = startValues(fields, {}, true);
  const form = new FormData();
  for (const [k, v] of Object.entries({ app: 'operations', object, ...more })) form.set(k, v);
  for (const f of fields.filter((x) => x.type === 'checkbox' && x.editable)) {
    form.set(`cb:${f.apiName}`, '1');
    if (change[f.apiName] ?? ticked(fields, current, f.apiName)) form.set(`f:${f.apiName}`, 'true');
  }
  await saveRecordAction(undefined, form).then((s) => expect(s?.error).toBeUndefined(), (e) => expect(String(e.message)).toMatch(/^redirect/));
  return (await rawRecords(w.orgId, object)).find((r) => r.name === more['f:name'])!.data;
}

beforeAll(async () => {
  w = await workspace();
  signedIn.cu = w.admin;
});

describe('boxes on a new record', () => {
  it('save a warehouse as active unless the box is unticked', async () => {
    expect((await send('Warehouse', { 'f:name': 'Left alone' })).isActive).toBe(true);
    expect((await send('Warehouse', { 'f:name': 'Unticked' }, { isActive: false })).isActive).toBe(false);
  });

  it('start as the field says, on every object', async () => {
    for (const object of ['Warehouse', 'EmployeeContract', 'Enquiry', 'Product', 'Customer']) {
      const obj = (await describeObject(w.orgId, object))!;
      const fields = await fieldsOf(object, true);
      const current = startValues(fields, {}, true);
      for (const f of fields.filter((x) => x.type === 'checkbox')) expect([f.apiName, ticked(fields, current, f.apiName)]).toEqual([f.apiName, obj.byApi[f.apiName].settings.defaultValue === true]);
    }
  });

  it('keep what was chosen: in the link, before a failed save, and on a saved record', async () => {
    const fields = await fieldsOf('Warehouse', true);
    expect(ticked(fields, startValues(fields, { isActive: 'false' }, true), 'isActive')).toBe(false);
    expect(ticked(fields, startValues(fields, { isActive: false }, false), 'isActive')).toBe(false);
    const id = await save(w.admin, 'Warehouse', null, { name: 'Old', isActive: false });
    const edit = await fieldsOf('Warehouse', false);
    expect(ticked(edit, startValues(edit, await values(w.admin, 'Warehouse', id), false), 'isActive')).toBe(false);
  });

  it('start the same in the “+ Create” form of a lookup', async () => {
    const form = await quickCreateForm('Warehouse', 'New place');
    if ('error' in form) throw new Error(form.error);
    const box = form.fields.find((f) => f.apiName === 'isActive');
    if (box) expect(startValues(form.fields, form.values, true).isActive).toBe(true);
    else expect(form.fields.length).toBeGreaterThan(0); // not asked there: the server fills it in
  });
});
