import { expect, test, type Page } from '@playwright/test';

// Phone-first checks. The rules are the ones an app screen can be held to: one column,
// nothing scrolls sideways, every control is a 44px target, and the care plan is a sheet
// (a desktop sidebar squeezed onto a phone fails).

const sidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Visible buttons and links of the app smaller than 44px in either direction. */
const smallTargets = (page: Page, scope: string) =>
  page.evaluate((selector) => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(`${selector} button, ${selector} a[href], ${selector} [role="radio"]`)) {
      // The chat kit draws its own message toolbar and composer; they are not ours to size.
      if (el.closest('[data-copilotkit]') && !el.closest('[data-testid]')) continue;
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (!box.width || style.visibility === 'hidden' || style.display === 'none') continue;
      if (box.height < 43.5 || box.width < 43.5) {
        out.push(`${(el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 30)} ${Math.round(box.width)}x${Math.round(box.height)}`);
      }
    }
    return out;
  }, scope);

const LIST = '[data-testid="results-active"] ol';

test('one column: the need, its map and its list, and the plan is a sheet', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('starters')).toBeVisible();
  await expect(page.getByTestId('care-plan')).toHaveCount(0);
  await expect(page.getByTestId('results-active')).toHaveCount(0);
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  expect(await smallTargets(page, 'header')).toEqual([]);
  expect(await smallTargets(page, '[data-testid="starters"]')).toEqual([]);

  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('results-active')).toBeVisible();

  // One column: a row is as wide as the screen, and its targets are full size.
  const row = page.getByTestId('result').first();
  await expect(row).toBeVisible();
  expect((await row.boundingBox())!.width).toBeGreaterThan(340);
  await row.getByTestId('result-open').tap();
  expect(await smallTargets(page, LIST)).toEqual([]);
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);

  // The first add opens the plan: it rises from the bottom, full width.
  await expect(page.getByTestId('plan-count')).toHaveText('0');
  await row.getByTestId('result-add').tap();
  await expect(page.getByTestId('plan-count')).toHaveText('1');
  const sheet = page.getByTestId('care-plan-sheet');
  await expect(sheet.getByTestId('plan-resource')).toContainText('Veterans Housing and Employment Program');
  await page.waitForTimeout(400); // it slides up; measure it where it lands
  const sheetBox = (await sheet.boundingBox())!;
  expect(Math.round(sheetBox.width)).toBe(390);
  expect(Math.round(sheetBox.y + sheetBox.height)).toBe(844);
  expect(await smallTargets(page, '[data-testid="care-plan-sheet"]')).toEqual([]);
  await sheet.getByRole('button', { name: /^Remove / }).tap();
  await expect(sheet.getByTestId('plan-resource')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await expect(page.getByTestId('plan-count')).toHaveText('0');
});

test('the story reads down: the situation, then the map above the list, then the next need', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('result')).toHaveCount(4);
  expect(await smallTargets(page, 'header')).toEqual([]);
  expect(await smallTargets(page, '[data-testid="need-steps"]')).toEqual([]);

  const map = page.getByTestId('map-pane');
  await expect(map).toBeVisible();
  const steps = (await page.getByTestId('need-steps').boundingBox())!;
  const mapBox = (await map.boundingBox())!;
  const rowBox = (await page.getByTestId('result').first().boundingBox())!;
  expect(steps.y).toBeLessThan(mapBox.y);
  expect(mapBox.y).toBeLessThan(rowBox.y);
  expect(Math.round(mapBox.width)).toBe(358);
  await expect(page.getByTestId('care-plan-map')).toHaveAttribute('data-step-sites', '4');
  await page.getByTestId('next-need').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('next-need')).toBeVisible();
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
});

test('details and the emergency question fit a phone', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Not safe at home' }).click();
  const popup = page.getByTestId('emergency-popup');
  await expect(popup).toBeVisible({ timeout: 10_000 }); // once the agent agrees
  const call = (await popup.getByRole('link', { name: /Call 988/ }).boundingBox())!;
  expect(call.height).toBeGreaterThanOrEqual(44);
  expect(call.width).toBeGreaterThan(280); // a call button spans the popup
  expect(await smallTargets(page, '[data-testid="emergency-popup"]')).toEqual([]);
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await popup.getByRole('button', { name: 'Yes, I am in danger' }).tap();
  // It comes with the U-0 search the held tap starts: after two scripted delays.
  const danger = page.getByTestId('emergency-popup');
  await expect(danger).toContainText('If you are in danger, call now.', { timeout: 10_000 });
  await danger.getByRole('button', { name: 'Continue to results' }).tap();

  const row = page.getByTestId('result').first();
  await row.getByTestId('result-open').tap();
  await expect(row.getByTestId('result-details')).toBeVisible();
  expect(await smallTargets(page, LIST)).toEqual([]);
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
});
test('follow-up questions fit a phone', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Not sure' }).click();
  const followups = page.getByTestId('followups');
  await expect(followups).toBeVisible();
  await expect(followups.getByRole('button', { name: 'A job' })).toBeVisible();
  expect(await smallTargets(page, '[data-testid="followups"]')).toEqual([]);
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await followups.getByRole('button', { name: 'Money for food' }).tap();
  // Food is met at a place: the place question fits a phone too, with a 16px input.
  const ask = page.getByTestId('ask-place');
  await expect(ask).toBeVisible();
  expect(await smallTargets(page, '[data-testid="ask-place"]')).toEqual([]);
  const size = await ask.getByRole('textbox').evaluate((el) => getComputedStyle(el).fontSize);
  expect(size).toBe('16px');
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
});

test('new chat is one tap on a phone', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  await page.getByTestId('result-open').first().tap();
  await page.getByTestId('result-add').first().tap();
  await expect(page.getByTestId('plan-count')).toHaveText('1');
  await page.getByTestId('care-plan-sheet').getByRole('button', { name: 'Close' }).tap();
  expect(await smallTargets(page, 'header')).toEqual([]);
  await page.getByTestId('new-chat').tap();
  await expect(page.getByTestId('starters')).toBeVisible();
  await expect(page.getByTestId('plan-count')).toHaveText('0');
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
});

test('nothing scrolls sideways at 320', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Home from hospital' }).click();
  await expect(page.getByTestId('ask-place')).toBeVisible();
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await page.getByTestId('ask-place').getByRole('textbox').fill('99201');
  await page.getByTestId('ask-place').getByRole('button', { name: 'Search here' }).tap();
  await expect(page.getByTestId('results-active')).toBeVisible();
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await expect(page.getByTestId('map-pane')).toBeVisible();
  await expect(page.getByTestId('result').first()).toBeVisible();
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: /Care plan/ }).tap();
  await expect(page.getByTestId('care-plan-sheet')).toBeVisible();
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
});