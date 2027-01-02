/** The list under a search field is seen in full, wherever the field is: in a card, at the foot of the page, in a dialog. */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { signUp } from './sign-up';

/** Every corner of the list is really on top, and it sits against its field. */
async function seen(page: Page, list: Locator, field: Locator) {
  await expect(list.getByRole('option').first()).toBeVisible();
  const [l, f] = [(await list.boundingBox())!, (await field.boundingBox())!];
  expect(Math.abs(l.width - f.width)).toBeLessThan(6);
  expect(Math.min(Math.abs(l.y - (f.y + f.height)), Math.abs(f.y - (l.y + l.height)))).toBeLessThan(12);
  for (const y of [l.y + 4, l.y + l.height / 2, l.y + l.height - 4])
    expect(await list.evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x, y)), [l.x + l.width / 2, y])).toBe(true);
}

test('search lists are not cut off', async ({ page }, info) => {
  await signUp(page, 'fleet');
  await page.setViewportSize({ width: 1312, height: 748 });
  await page.goto('/app/fleet/VehicleCrew/new');
  const owner = page.getByRole('combobox', { name: 'Owner' });
  await owner.click();
  await seen(page, page.getByRole('listbox', { name: 'Owner' }), owner);
  await info.attach('owner', { body: await page.screenshot({ path: process.env.SHOT }), contentType: 'image/png' });
  await page.getByRole('listbox', { name: 'Owner' }).getByRole('option').first().getByRole('button').click();
  await expect(page.getByRole('button', { name: 'Clear Owner' })).toBeVisible();
  await expect(page.getByRole('listbox')).toHaveCount(0);

  // In the small form that opens over the page.
  await page.goto('/app/fleet/WorkshopJobLine/new');
  await page.getByRole('combobox', { name: 'Workshop Job Card' }).click();
  await page.getByRole('button', { name: /^Create / }).click();
  const dialog = page.getByRole('dialog');
  const inner = dialog.getByRole('combobox', { name: 'Vehicle' });
  await inner.click();
  await seen(page, page.getByRole('listbox', { name: 'Vehicle' }), inner);
});
