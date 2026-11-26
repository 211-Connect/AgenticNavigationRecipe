import { expect, test, type Page } from '@playwright/test';

// One browser test per scripted scenario. No keys: scripted model, recorded V2 answers.

/** The care plan and case notes are folded away: open the sheet, and get it. */
async function openPlan(page: Page) {
  await page.getByTestId('open-care-plan').click();
  const sheet = page.getByTestId('care-plan-sheet');
  await expect(sheet).toBeVisible();
  return sheet.getByTestId('care-plan');
}

async function closePlan(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('care-plan-sheet')).toHaveCount(0);
}

/** The place question: typed words go as a new message. */
async function answerPlace(page: Page, words: string) {
  const ask = page.getByTestId('ask-place').last();
  await ask.getByPlaceholder('County, ZIP code or city').fill(words);
  await ask.getByRole('button', { name: 'Search here' }).click();
}

test('the veteran: one need at a time, a prioritized list beside the map, then a plan built from it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();

  // Rent first: the jobs need waits its turn. The chat says the list changed; the list
  // itself is beside it.
  await expect(page.getByTestId('results-update')).toHaveCount(1);
  await expect(page.getByTestId('results-update')).toContainText('Keeping My Home');
  const steps = page.getByTestId('need-steps');
  await expect(steps.getByTestId('need-step-count')).toHaveText('Need 1 of 2');
  await expect(steps.locator('[data-need="N-HOU-02"]')).toHaveAttribute('data-status', 'active');
  await expect(steps.locator('[data-need="N-WRK-01"]')).toHaveAttribute('data-status', 'waiting');

  const list = page.getByTestId('results-active');
  await expect(list).toHaveAttribute('data-need', 'N-HOU-02');
  await expect(list.getByTestId('results-query')).toContainText('rent assistance veterans');
  const rows = list.getByTestId('result');
  await expect(rows).toHaveCount(4);
  const first = rows.first();
  await expect(first).toContainText('Veterans Housing and Employment Program');
  await expect(first).toContainText('Covers Keeping My Home and Finding a Job');
  await expect(page.getByTestId('results-waiting')).toContainText('Finding a Job');

  // Call and Directions are plain links; they do not go through the agent.
  await expect(first.getByRole('link', { name: 'Call' })).toHaveAttribute('href', /^tel:\d+/);
  await expect(first.getByRole('link', { name: 'Directions' })).toHaveAttribute(
    'href',
    /^https:\/\/www\.google\.com\/maps\/dir\//,
  );

  // The list is numbered pins on the map.
  await expect(page.getByTestId('care-plan-map')).toHaveAttribute('data-step-sites', '4');

  // The plan is folded away: each need with its urgency, V2's echo, and the case notes.
  let plan = await openPlan(page);
  await expect(plan.getByTestId('plan-need')).toHaveCount(2);
  await expect(plan.getByTestId('plan-need').first()).toContainText('Ongoing');
  await expect(plan.getByTestId('plan-need').first().getByTestId('need-status')).toHaveText('Now');
  await expect(plan.getByTestId('intent-echo').first()).toContainText('caller · use');
  await expect(plan.getByTestId('coming-soon')).toContainText('Military service: Veteran');
  await expect(plan.getByTestId('case-notes')).toContainText('Out of work for months');
  await closePlan(page);

  // Add: the row says so and stays where it is.
  await first.getByTestId('result-add').click();
  await expect(first.getByTestId('result-add')).toHaveText(/Added/);
  await expect(rows.first()).toHaveAttribute('data-resource-id', 'fixture-002');
  await expect(page.getByTestId('plan-count')).toHaveText('1');

  // Details open in place, with the source 211.
  await first.getByRole('button', { name: 'Details' }).click();
  await expect(first.getByTestId('result-details')).toContainText('Washington 211');

  // Dismiss takes a service off the list and the map; the others keep their order.
  await list.locator('[data-resource-id="fixture-004"]').getByTestId('result-dismiss').click();
  await expect(rows).toHaveCount(3);
  await expect(list.locator('[data-resource-id="fixture-004"]')).toHaveCount(0);
  await expect(rows.first()).toHaveAttribute('data-resource-id', 'fixture-002');

  // Remove takes it out of the plan again. Every V2 call is listed, and no key is in it.
  plan = await openPlan(page);
  await expect(plan.getByTestId('plan-resource')).toContainText('Veterans Housing and Employment Program');
  await plan.getByRole('button', { name: /^Remove / }).click();
  await expect(plan.getByTestId('plan-resource')).toHaveCount(0);
  await plan.getByText(/V2 calls/).click();
  await expect(plan.getByTestId('v2-calls')).toContainText('needs=N-HOU-02&');
  await expect(plan.getByTestId('v2-calls')).not.toContainText('x-api-key=');
  await closePlan(page);
});

test('the same results again leave the list as it is: nothing is listed twice', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('result')).toHaveCount(4);
  const input = page.getByRole('textbox').first();
  await input.fill("I'm a veteran. I've been out of work for months and I can't keep up with rent.");
  await input.press('Enter');
  await expect(page.getByText(/Thank you for your service/)).toHaveCount(2);
  await expect(page.getByTestId('results-update')).toHaveCount(1);
  await expect(page.getByTestId('result')).toHaveCount(4);
});

test('next need asks where first, and a county becomes an outline on the map', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('results-update')).toHaveCount(1);

  // Jobs are met at a place: code asks, with no model call.
  await page.getByTestId('next-need').click();
  const ask = page.getByTestId('ask-place');
  await expect(ask).toContainText('Where should I look for finding a job?');
  await expect(ask).toContainText('A county, ZIP code or city is enough');
  await expect(page.getByTestId('need-steps').locator('[data-need="N-HOU-02"]')).toHaveAttribute('data-status', 'done');

  await answerPlace(page, 'King County');
  await expect(page.getByTestId('results-update')).toHaveCount(2);
  await expect(page.getByTestId('results-active')).toHaveAttribute('data-need', 'N-WRK-01');
  await expect(page.getByTestId('results-query')).toContainText('job search help veterans');
  // The rent list folds away, still there.
  await expect(page.getByTestId('results-done')).toHaveAttribute('data-need', 'N-HOU-02');
  await expect(ask).toContainText('Looking near King County, WA');
  await expect(page.getByTestId('need-steps-place')).toHaveText('King County, WA');

  // The map outlines the county and pins the job options.
  const map = page.getByTestId('care-plan-map');
  await expect(map).toHaveAttribute('data-area', 'King County, WA');
  await expect(map).toHaveAttribute('data-step-sites', '3');
  await expect(page.getByTestId('map-legend-area')).toContainText('Your area: King County, WA');

  const plan = await openPlan(page);
  await expect(plan.getByTestId('plan-place')).toContainText('King County, WA');
  await plan.getByText(/V2 calls/).click();
  await expect(plan.getByTestId('v2-calls')).toContainText('Place lookup (Regions)');
  await expect(plan.getByTestId('v2-calls')).toContainText('region=county%3A53033');
  await closePlan(page);

  // The last need done: Finish wraps up.
  await page.getByTestId('next-need').click();
  await expect(page.getByText(/That is every need you told me about/)).toBeVisible();
  await expect(page.getByTestId('need-step-count')).toContainText('All 2 needs done');
});

test('the ack shows first, before any card, and the reply does not repeat it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  const ack = page.getByText('Thank you for telling me. I am looking for help for you now.');
  await expect(ack).toBeVisible();
  // The model is still reading: no list yet.
  await expect(page.getByTestId('results-update')).toHaveCount(0);
  await expect(page.getByTestId('results-update')).toHaveCount(1);
  await expect(page.getByText(/Thank you for your service/)).toBeVisible();
  await expect(ack).toHaveCount(1);
});

test('urgency sets the order, one need at a time, after a ZIP code', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Home from hospital' }).click();
  // In-home care comes to her: code asks where before any search.
  await expect(page.getByTestId('ask-place')).toContainText('Where do you live?');
  await expect(page.getByTestId('results-update')).toHaveCount(0);
  await expect(page.getByTestId('results-active')).toContainText('Waiting for your area');

  await answerPlace(page, '99201');
  const updates = page.getByTestId('results-update');
  await expect(updates).toHaveCount(1);
  await expect(page.getByTestId('care-plan-map')).toHaveAttribute('data-area', '99201 — Spokane, WA');
  await page.getByTestId('next-need').click();
  await expect(updates).toHaveCount(2);
  await expect(page.getByTestId('results-query')).toContainText('meal delivery seniors');
  await page.getByTestId('next-need').click();
  await expect(updates).toHaveCount(3);
  await expect(page.getByTestId('results-query')).toContainText('walker');
  await expect(page.getByTestId('results-done')).toHaveCount(2);

  const plan = await openPlan(page);
  await expect(plan.getByTestId('plan-need')).toHaveCount(3);
  await expect(plan.locator('[data-need="N-DLC-01"]')).toContainText('Today');
  await expect(plan.locator('[data-need="N-DLC-04"]')).toContainText('Ongoing');
  await expect(plan.locator('[data-need="N-DLC-01"]').getByTestId('need-status')).toHaveText('Done');
});

test('the emergency question opens as a popup with tap-to-call hotlines', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Not safe at home' }).click();

  const popup = page.getByTestId('emergency-popup');
  await expect(popup).toBeVisible();
  await expect(popup).toContainText('Are you or someone else in danger right now?');
  await expect(popup.getByRole('link', { name: /Call 988/ })).toHaveAttribute('href', 'tel:988');
  await expect(popup.getByRole('link', { name: /Call 911/ })).toHaveAttribute('href', 'tel:911');
  // It comes first, while the model is still working: no cards yet. The tap is made now,
  // while the run goes on, and is held until the agent is free.
  await expect(page.getByTestId('results-update')).toHaveCount(0);

  await popup.getByRole('button', { name: 'Yes, I am in danger' }).click();
  // The numbers stay on screen while the tap waits.
  await expect(page.getByTestId('emergency').first()).toContainText('Call 988');

  // Then V2's hotline card, and the results searched with U-0. Safety never waits for a place.
  const danger = page.getByTestId('emergency-popup');
  await expect(danger).toContainText('If you are in danger, call now.');
  await danger.getByRole('button', { name: 'Continue to results' }).click();
  await expect(page.getByTestId('emergency').first()).toContainText('Call 988');
  await expect(page.getByTestId('results-update')).toHaveCount(2);
  await expect(page.getByTestId('ask-place')).toHaveCount(0);
  // One safety question, answered once.
  await expect(page.getByTestId('emergency-popup')).toHaveCount(0);
  const plan = await openPlan(page);
  await plan.getByText(/V2 calls/).click();
  await expect(plan.getByTestId('v2-calls')).toContainText('urgency=U-0');
});

test('a soft emergency question is a card, not a popup', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Shutoff notice' }).click();
  const card = page.getByTestId('emergency');
  await expect(card).toHaveAttribute('data-soft', 'true');
  await expect(page.getByTestId('emergency-popup')).toHaveCount(0);
  await card.getByRole('button', { name: 'No, I am safe, I need help today' }).click();
  await expect(page.getByTestId('results-update')).toHaveCount(1);
  await expect(page.getByTestId('result').first()).toContainText('Emergency Energy Assistance');
});

test('when the model is not sure, it asks in its own words, and a tap made mid-run is held', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Not sure' }).click();
  const followups = page.getByTestId('followups');
  await expect(followups).toContainText('What do you need help with most?');
  await expect(followups.getByTestId('own-words')).toBeVisible();
  // The run is still going (its last step takes a moment): the tap waits.
  await followups.getByRole('button', { name: 'Money for food' }).click();
  await expect(followups.getByRole('button', { name: 'Money for food' })).toHaveAttribute('aria-pressed', 'true');
  await expect(followups.getByTestId('followups-status')).toContainText('when I finish');
  // Then it goes as the next run's input. Food is met at a place: code asks where.
  await expect(followups.getByTestId('followups-status')).toContainText('sent');
  await expect(page.getByTestId('ask-place')).toBeVisible();
  await answerPlace(page, '99201');
  await expect(page.getByTestId('results-update')).toHaveCount(1);
  // A virtual service is on the list, plainly marked, and the map says why it has no pin.
  const online = page.locator('[data-testid="result"][data-resource-id="fixture-031"]');
  await expect(online).toHaveAttribute('data-virtual', 'true');
  await expect(online.getByTestId('result-virtual')).toContainText('not on the map');
  await expect(online.getByRole('link', { name: 'Directions' })).toHaveCount(0);
  await expect(page.getByTestId('care-plan-map')).toHaveAttribute('data-virtual', '1');
  await expect(page.getByTestId('map-unmapped')).toContainText('1 is virtual');
  const plan = await openPlan(page);
  await expect(plan.locator('[data-need="N-FOD-01"]')).toBeVisible();
  await plan.getByText(/V2 calls/).click();
  // The typed place is a message too, so triage read it.
  await expect(plan.getByTestId('v2-calls').getByText(/Emergency check/)).toHaveCount(2);
});

test('own words in a follow-up are a new message', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Not sure' }).click();
  const followups = page.getByTestId('followups');
  await expect(followups).toBeVisible();
  await followups.getByLabel('In your own words').fill('Where is the WIC office?');
  await followups.getByRole('button', { name: 'Send', exact: true }).click();
  // A WIC office is a place to go: searching without a place still works.
  await page.getByTestId('skip-place').click();
  await expect(page.getByTestId('result').first()).toContainText('WIC Clinic');
  await expect(page.getByTestId('ask-place')).toContainText('Searching without a place');
  const plan = await openPlan(page);
  await plan.getByText(/V2 calls/).click();
  await expect(plan.getByTestId('v2-calls').getByText(/Emergency check/)).toHaveCount(2);
});

test('a typed message works the same as a starter', async ({ page }) => {
  await page.goto('/');
  const input = page.getByRole('textbox').first();
  await input.fill('Where is the WIC office?');
  await input.press('Enter');
  await answerPlace(page, '98101');
  await expect(page.getByTestId('results-update')).toHaveCount(1);
  await expect(page.getByTestId('result').first()).toContainText('WIC Clinic');
});

test('one service at two offices: pick the easiest from the map, the agent\'s question, or the list', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'WIC office' }).click();
  await answerPlace(page, '98101');
  const row = page.locator('[data-testid="result"][data-location-ids~="fixture-024"]');
  await expect(row.getByTestId('result-location')).toHaveCount(2);
  await expect(row.getByTestId('result-locations')).toContainText('Offered at 2 locations: pick the easiest');
  await expect(row).toHaveAttribute('data-resource-id', 'fixture-020');
  // The other office is a light, numbered pin.
  await expect(page.getByTestId('map-legend')).toContainText('Other locations of a listed service');

  // The map: every layer was accepted, a pin answers the mouse and lifts its row, and the
  // other office's pin offers "Use this location".
  const map = page.getByTestId('care-plan-map');
  await expect(map).toHaveAttribute('data-layers', /care-plan-sites-step .*care-plan-sites-alt care-plan-sites-active care-plan-sites-rank/);
  await expect(map).toHaveAttribute('data-pins', /fixture-024@/);
  const pins = (await map.getAttribute('data-pins'))!.split(' ');
  const [x, y] = pins.find((p) => p.startsWith('fixture-024@'))!.split('@')[1].split(',').map(Number);
  const box = (await map.boundingBox())!;
  await page.mouse.move(box.x + x, box.y + y);
  await expect(page.getByTestId('map-tooltip')).toContainText('WIC Clinic');
  await expect(page.getByTestId('map-tooltip')).toContainText('Another location of #1');
  await expect(row).toHaveAttribute('data-highlighted', 'true');
  await page.mouse.click(box.x + x, box.y + y);
  await page.getByTestId('map-popup-use').click();
  await expect(row).toHaveAttribute('data-resource-id', 'fixture-024');

  // The agent asks too; a tap picks in code, held until the run ends.
  const question = page.getByTestId('followups');
  await expect(question).toContainText('Which one is easiest for you to get to?');
  await question.getByRole('button', { name: 'Olympia' }).click();
  await expect(row).toHaveAttribute('data-resource-id', 'fixture-020');

  // The list's chips pick too, with no model call; Add adds the office shown.
  await row.locator('[data-testid="result-location"][data-resource-id="fixture-024"]').click();
  await expect(row).toHaveAttribute('data-resource-id', 'fixture-024');
  await row.getByTestId('result-add').click();
  const plan = await openPlan(page);
  await expect(plan.getByTestId('plan-resource')).toContainText('Seattle office');
});

test('new chat starts over: an empty screen and a fresh care plan on the server', async ({ page }) => {
  await page.goto('/');
  const newChat = page.getByTestId('new-chat');
  await expect(newChat).toBeDisabled(); // nothing to clear yet
  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('result')).toHaveCount(4);
  await page.getByTestId('result-add').first().click();
  await expect(page.getByTestId('plan-count')).toHaveText('1');

  await newChat.click();
  await expect(page.getByTestId('starters')).toBeVisible();
  await expect(page.getByTestId('result')).toHaveCount(0);
  await expect(page.getByTestId('results-list')).toHaveAttribute('data-empty', 'true');
  await expect(page.getByTestId('need-steps')).toHaveCount(0);
  await expect(page.getByTestId('care-plan-map')).toHaveAttribute('data-sites', '0');
  let plan = await openPlan(page);
  await expect(plan.getByTestId('plan-need')).toHaveCount(0);
  await expect(plan.getByTestId('v2-calls')).toHaveCount(0);
  await closePlan(page);

  // The next conversation does not inherit the old one's needs.
  await page.getByRole('button', { name: 'WIC office' }).click();
  await page.getByTestId('skip-place').click();
  await expect(page.getByTestId('results-update')).toHaveCount(1);
  plan = await openPlan(page);
  await expect(plan.getByTestId('plan-need')).toHaveCount(1);
  await expect(plan.locator('[data-need="N-FOD-02"]')).toBeVisible();
  await expect(plan.getByTestId('plan-resource')).toHaveCount(0);
});

test('new chat while a question is open closes it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Not sure' }).click();
  await expect(page.getByTestId('followups')).toBeVisible();
  await page.getByTestId('new-chat').click();
  await expect(page.getByTestId('followups')).toHaveCount(0);
  await expect(page.getByTestId('starters')).toBeVisible();
  await page.getByRole('button', { name: 'WIC office' }).click();
  await expect(page.getByTestId('ask-place')).toBeVisible();
});
