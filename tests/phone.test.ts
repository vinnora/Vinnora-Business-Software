/** What a phone gets: the short form, and the pages left to larger screens. */
import { describe, expect, it } from 'vitest';
import { phoneFields } from '@/lib/data/phone-fields';
import { desktopOnlyPath, desktopOnlyView, onPhoneMenu } from '@/lib/shell/phone';

const field = (apiName: string, more: { type?: string; required?: boolean; editable?: boolean; settings?: { controllingField?: string; defaultValue?: string } } = {}) => ({ apiName, type: 'text', required: false, editable: true, settings: {}, ...more });

describe('the phone form', () => {
  it('starts with what is needed and the quick fields, and leaves the rest for later', () => {
    const fields = [field('lastName', { required: true }), field('mobile'), field('company'), field('designation'), field('rating'), field('score', { editable: false })];
    expect([...phoneFields('Enquiry', fields, {})].sort()).toEqual(['company', 'lastName', 'mobile']);
  });

  it('never hides a required field that does not fill itself in', () => {
    const fields = [field('a', { required: true }), field('status', { type: 'picklist', required: true, settings: { defaultValue: 'Draft' } }), ...'bcdefgh'.split('').map((n) => field(n)), field('z', { required: true })];
    const shown = phoneFields('My_Object', fields, {});
    expect(shown.has('a') && shown.has('z')).toBe(true);
    expect(phoneFields('Customer', fields, {}).has('status')).toBe(false);
  });

  it('shows what already has a value, and the dropdown another one depends on', () => {
    const fields = [field('country', { type: 'picklist' }), field('state', { type: 'picklist', settings: { controllingField: 'country' } }), field('notes', { type: 'longtext' }), field('optOut', { type: 'checkbox' }), field('ownerId')];
    expect([...phoneFields('Customer', fields, { state: 'Kerala', notes: 'Call after 5', optOut: false, ownerId: 'u1' })].sort()).toEqual(['country', 'notes', 'state']);
  });

  it("gives a company's own object its first simple fields", () => {
    const fields = [field('memo', { type: 'longtext' }), ...'abcdefg'.split('').map((n) => field(n))];
    expect([...phoneFields('Site_Visit', fields, {})]).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('pages for a larger screen', () => {
  it.each(['/setup', '/setup/objects/Customer/layouts', '/app/finance/statements', '/app/marketing/journeys/1', '/app/crm/Customer/duplicates', '/app/crm/Customer/merge'])('%s', (p) => expect(desktopOnlyPath(p)).toBe(true));
  it.each(['/setup/service', '/app/crm', '/app/crm/Customer', '/app/crm/Customer/new', '/app/crm/Customer/123', '/app/crm/today', '/app/people/myspace', '/profile/plan'])('not %s', (p) => expect(desktopOnlyPath(p)).toBe(false));

  it('goes by the tab on pages that have some of each', () => {
    expect(desktopOnlyView('/app/operations/inventory', 'valuation')).toBe(true);
    expect(desktopOnlyView('/app/operations/inventory', 'stock')).toBe(false);
    expect(desktopOnlyView('/app/crm/projects/123', 'gantt')).toBe(true);
    expect(desktopOnlyView('/app/crm/projects/123', null)).toBe(false);
  });

  it('keeps set-up records out of the phone menu', () => {
    expect(onPhoneMenu('Customer')).toBe(true);
    expect(onPhoneMenu('LedgerAccount')).toBe(false);
  });
});
