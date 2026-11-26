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

test('the chat has the whole screen and the plan is a sheet', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('starters')).toBeVisible();
  // No sidebar on a phone, and the map waits behind its button.
  await expect(page.getByTestId('care-plan')).toHaveCount(0);
  await expect(page.getByTestId('map-pane')).toBeHidden();
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  expect(await smallTargets(page, 'header')).toEqual([]);
  expect(await smallTargets(page, '[data-testid="starters"]')).toEqual([]);

  await page.getByRole('button', { name: 'The veteran' }).click();
  const group = page.getByTestId('resource-group').first();
  await expect(group).toBeVisible();
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);

  // One column: the card is as wide as the chat column, and its main action spans it.
  const card = group.getByTestId('resource-card');
  const cardBox = (await card.boundingBox())!;
  const addBox = (await card.getByTestId('add-to-plan').boundingBox())!;
  expect(cardBox.width).toBeGreaterThan(300);
  expect(addBox.width).toBeGreaterThan(cardBox.width * 0.8);
  expect(await smallTargets(page, '[data-testid="resource-group"]')).toEqual([]);

  // Adding shows in the header count without opening anything.
  await expect(page.getByTestId('plan-count')).toHaveText('0');
  await card.getByTestId('add-to-plan').tap();
  await expect(page.getByTestId('plan-count')).toHaveText('1');

  // The plan rises from the bottom, full width.
  await page.getByTestId('open-care-plan').tap();
  const sheet = page.getByTestId('care-plan-sheet');
  await expect(sheet.getByTestId('plan-resource')).toContainText('Veterans Housing and Employment Program');
  const sheetBox = (await sheet.boundingBox())!;
  expect(Math.round(sheetBox.width)).toBe(390);
  expect(Math.round(sheetBox.y + sheetBox.height)).toBe(844);
  expect(await smallTargets(page, '[data-testid="care-plan-sheet"]')).toEqual([]);
  await sheet.getByRole('button', { name: /^Remove / }).tap();
  await expect(sheet.getByTestId('plan-resource')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await expect(page.getByTestId('plan-count')).toHaveText('0');
});

test('a swipe along the carousel picks the option it lands on', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  const group = page.getByTestId('resource-group').first();
  const options = group.getByTestId('resource-option');
  await expect(options.first()).toHaveAttribute('aria-checked', 'true');
  // The next option peeks in, so it is plain there is more to the right.
  const first = (await options.first().boundingBox())!;
  const second = (await options.nth(1).boundingBox())!;
  expect(second.x).toBeLessThan(390);
  expect(first.width).toBeLessThan(330);
  // No arrows on a phone.
  await expect(group.getByRole('button', { name: 'Next option' })).toBeHidden();

  const track = group.getByTestId('resource-carousel');
  await track.evaluate((el, x) => el.scrollTo({ left: x, behavior: 'instant' }), second.x - first.x);
  await expect(options.nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(group.getByTestId('resource-card')).toContainText('Supportive Services for Veteran Families');
  // A tap still picks.
  await options.nth(2).tap();
  await expect(options.nth(2)).toHaveAttribute('aria-checked', 'true');
});

test('details and the emergency question fit a phone', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Not safe at home' }).click();
  const popup = page.getByTestId('emergency-popup');
  await expect(popup).toBeVisible();
  const call = (await popup.getByRole('link', { name: /Call 988/ }).boundingBox())!;
  expect(call.height).toBeGreaterThanOrEqual(44);
  expect(call.width).toBeGreaterThan(280); // a call button spans the popup
  expect(await smallTargets(page, '[data-testid="emergency-popup"]')).toEqual([]);
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await popup.getByRole('button', { name: 'Yes, I am in danger' }).tap();
  const danger = page.getByTestId('emergency-popup');
  await expect(danger).toContainText('If you are in danger, call now.');
  await danger.getByRole('button', { name: 'Continue to results' }).tap();

  const card = page.getByTestId('resource-card').first();
  await card.getByRole('button', { name: 'Details' }).tap();
  const details = page.getByTestId('resource-details');
  await expect(details).toBeVisible();
  const box = (await details.boundingBox())!;
  expect(Math.round(box.width)).toBe(390);
  expect(await smallTargets(page, '[data-testid="resource-details"]')).toEqual([]);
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

test('chat and map take turns with the screen on a phone', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('resource-group').first()).toBeVisible();
  // The map button counts the pins waiting on it.
  const toMap = page.getByTestId('view-map');
  await expect(toMap).toContainText('4');
  expect(await smallTargets(page, 'header')).toEqual([]);
  expect(await smallTargets(page, '[data-testid="need-steps"]')).toEqual([]);

  await toMap.tap();
  await expect(toMap).toHaveAttribute('aria-pressed', 'true');
  const pane = page.getByTestId('map-pane');
  await expect(pane).toBeVisible();
  await expect(page.getByRole('main', { name: 'Chat' })).toBeHidden();
  const box = (await pane.boundingBox())!;
  expect(Math.round(box.width)).toBe(390);
  await expect(page.getByTestId('care-plan-map')).toHaveAttribute('data-step-sites', '4');
  // The step bar stays: the next need is one tap away from the map too.
  await expect(page.getByTestId('next-need')).toBeVisible();
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);

  // Back to the chat, where it was.
  await page.getByTestId('view-chat').tap();
  await expect(pane).toBeHidden();
  await expect(page.getByTestId('resource-group').first()).toBeVisible();
});

test('new chat is one tap on a phone', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('resource-group').first()).toBeVisible();
  await page.getByTestId('add-to-plan').first().tap();
  await expect(page.getByTestId('plan-count')).toHaveText('1');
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
  await page.getByTestId('ask-place').getByRole('textbox').fill('98101');
  await page.getByTestId('ask-place').getByRole('button', { name: 'Search here' }).tap();
  await expect(page.getByTestId('resource-group')).toHaveCount(1);
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await page.getByTestId('view-map').tap();
  await expect(page.getByTestId('map-pane')).toBeVisible();
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: /Care plan/ }).tap();
  await expect(page.getByTestId('care-plan-sheet')).toBeVisible();
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
});
