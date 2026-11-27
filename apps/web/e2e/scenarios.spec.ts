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
  await ask.getByPlaceholder('ZIP code, city or county').fill(words);
  await ask.getByRole('button', { name: 'Search here' }).click();
}

test('the veteran: one need at a time, a prioritized list beside the map, then a plan built from it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();

  // Rent first: the jobs need waits its turn.
  await expect(page.getByTestId('chapter-said')).toContainText("I'm a veteran.");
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
  // A row opens to say why it was picked: the SUNE needs V2 matched it to.
  await first.getByTestId('result-open').click();
  const why = first.getByTestId('result-why');
  await expect(why.locator('[data-kind="need"]')).toContainText('Keeping My Home');
  await expect(why.locator('[data-kind="also"]')).toContainText('Finding a Job');
  await expect(first.getByTestId('result-details')).toContainText('Washington 211');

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

  // Add: the service moves to the plan, which opens the first time to show where it went.
  await first.getByTestId('result-add').click();
  const sheet = page.getByTestId('care-plan-sheet');
  await expect(sheet.getByTestId('plan-resource')).toContainText('Veterans Housing and Employment Program');
  await expect(page.getByTestId('plan-count')).toHaveText('1');
  await closePlan(page);
  await expect(rows).toHaveCount(3);
  await expect(list.locator('[data-resource-id="fixture-002"]')).toHaveCount(0);

  // Dismiss takes a service off the list and the map; the others keep their order.
  const fourth = list.locator('[data-resource-id="fixture-004"]');
  await fourth.getByTestId('result-open').click();
  await fourth.getByTestId('result-dismiss').click();
  await expect(rows).toHaveCount(2);
  await expect(list.locator('[data-resource-id="fixture-004"]')).toHaveCount(0);

  // The API button shows the call itself, with no key in it.
  await page.getByRole('button', { name: 'API' }).click();
  await expect(page.getByTestId('results-api')).toContainText('needs=N-HOU-02&');
  await expect(page.getByTestId('results-api')).not.toContainText('x-api-key');
  // Remove takes it out of the plan again.
  plan = await openPlan(page);
  await expect(plan.getByTestId('plan-resource')).toContainText('Veterans Housing and Employment Program');
  await plan.getByRole('button', { name: /^Remove / }).click();
  await expect(plan.getByTestId('plan-resource')).toHaveCount(0);
  // Put back, it is on the list again at its number.
  await closePlan(page);
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toHaveAttribute('data-resource-id', 'fixture-002');
  await closePlan(page);
});

test('the same results again leave the list as it is: nothing is listed twice', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('result')).toHaveCount(4);
  const input = page.getByRole('textbox').first();
  await input.fill("I'm a veteran. I've been out of work for months and I can't keep up with rent.");
  await input.press('Enter');
  // The agent answers the latest words: its new ack, then its reply, in the same place.
  await expect(page.getByText('Thank you for telling me. I am looking for help for you now.')).toBeVisible();
  await expect(page.getByText(/Thank you for your service/)).toHaveCount(1);
  await expect(page.getByTestId('results-active')).toHaveCount(1);
  await expect(page.getByTestId('result')).toHaveCount(4);
});

test('next need asks where first, and a county becomes an outline on the map', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('result')).toHaveCount(4);

  // Jobs are met at a place: code asks, with no model call.
  await page.getByTestId('next-need').click();
  const ask = page.getByTestId('ask-place');
  await expect(ask).toContainText('Where should I look for finding a job?');
  await expect(page.getByTestId('need-steps').locator('[data-need="N-HOU-02"]')).toHaveAttribute('data-status', 'done');

  await answerPlace(page, 'King County');
  await expect(page.getByTestId('results-active')).toHaveAttribute('data-need', 'N-WRK-01');
  await expect(page.getByTestId('results-query')).toContainText('job search help veterans');
  // Answered, the question leaves; the place is beside the need.
  await expect(page.getByTestId('ask-place')).toHaveCount(0);
  await expect(page.getByTestId('need-steps-place')).toHaveText('King County, WA');

  // The map outlines the county and pins the job options.
  const map = page.getByTestId('care-plan-map');
  await expect(map).toHaveAttribute('data-area', 'King County, WA');
  await expect(map).toHaveAttribute('data-step-sites', '3');

  const plan = await openPlan(page);
  await expect(plan.getByTestId('plan-place')).toContainText('King County, WA');
  await closePlan(page);

  // The last need done: Finish wraps up.
  await page.getByTestId('next-need').click();
  await expect(page.getByText(/That is every need you told me about/)).toBeVisible();
  await expect(page.getByTestId('need-step-count')).toContainText('All 2 needs done');
});

test('a need that waits is a tap away: it becomes the one worked now', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('result')).toHaveCount(4);
  const steps = page.getByTestId('need-steps');
  await steps.locator('[data-need="N-WRK-01"] button').click();
  await expect(steps.locator('[data-need="N-WRK-01"]')).toHaveAttribute('data-status', 'active');
  await expect(steps.locator('[data-need="N-HOU-02"]')).toHaveAttribute('data-status', 'waiting');
  await expect(page.getByTestId('ask-place')).toContainText('Where should I look for finding a job?');
  // The tabs did not move: only the underline did.
  await expect(steps.getByTestId('need-step').first()).toHaveAttribute('data-need', 'N-HOU-02');
  // And back: the rent list is still there, with no new search.
  await steps.locator('[data-need="N-HOU-02"] button').click();
  await expect(page.getByTestId('results-active')).toHaveAttribute('data-need', 'N-HOU-02');
  await expect(page.getByTestId('result')).toHaveCount(4);
});

test('the count is what the agent kept, and paging shows only when there is more to see', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('result')).toHaveCount(4);
  // The agent kept 4 of the 5 V2 returned.
  await expect(page.getByTestId('results-count')).toHaveText('4 relevant · from 5 results');
  await expect(page.getByTestId('pager')).toHaveCount(0);
});

test('Details shows the full record of a listed service, from the list and from the plan', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  const first = page.getByTestId('result').first();
  await first.getByTestId('result-open').click();
  await first.getByTestId('result-more').click();
  const details = page.getByTestId('resource-details');
  await expect(details).toBeVisible();
  await expect(details).toContainText('Veterans Housing and Employment Program');
  await expect(details).toContainText('Source: Washington 211');
  // The record was fetched for the listed services (offline: built from the recorded hits).
  await expect(details.getByTestId('details-partial')).toHaveCount(0);
  await expect(details.getByRole('link', { name: 'Call' })).toHaveAttribute('href', /^tel:\d+/);
  // Add from the sheet, then open the same record from the plan.
  await details.getByTestId('result-add').click();
  await expect(details).toHaveCount(0);
  const sheet = page.getByTestId('care-plan-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByTestId('plan-resource-details').first().click();
  await expect(page.getByTestId('resource-details')).toContainText('Veterans Housing and Employment Program');
});

test('the plan shares by email, text or PDF, and a second add says so with Undo', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  await page.getByTestId('result-open').first().click();
  await page.getByTestId('result-add').first().click();
  const sheet = page.getByTestId('care-plan-sheet');
  const share = sheet.getByTestId('plan-share');
  await expect(share.getByRole('link', { name: 'Email' })).toHaveAttribute('href', /^mailto:\?subject=Care%20plan&body=.*Veterans%20Housing/);
  await expect(share.getByRole('link', { name: 'Text' })).toHaveAttribute('href', /^sms:\?&body=/);
  await expect(share.getByRole('button', { name: 'PDF' })).toBeEnabled();
  // The PDF is made in the browser and saved: no print dialog, nothing sent.
  const download = page.waitForEvent('download');
  await share.getByRole('button', { name: 'PDF' }).click();
  expect((await download).suggestedFilename()).toMatch(/^care-plan-\d{4}-\d{2}-\d{2}\.pdf$/);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  // The second add does not open the plan: a note says what was added, with Undo.
  await page.getByTestId('result-open').first().click();
  await page.getByTestId('result-add').first().click();
  const toast = page.getByTestId('added-toast');
  await expect(toast).toContainText('Added to plan');
  await expect(page.getByTestId('plan-count')).toHaveText('2');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('plan-count')).toHaveText('1');
});

test('nothing near the person, even searching wider, is flagged as a possible service gap', async ({ page }) => {
  await page.goto('/');
  const input = page.getByRole('textbox').first();
  await input.fill('I need help moving to my section 8 housing I just got');
  await input.press('Enter');
  await answerPlace(page, '98101');
  // Code widened the search (the area, then the broader need) and found nothing that fits.
  await expect(page.getByTestId('service-gap')).toContainText('possible service gap');
  // The page keeps what the agent did, step by step: the lookup, the search near the
  // person, the two widenings, and the gap.
  const trail = page.getByTestId('agent-trail').locator('li');
  await expect.poll(() => trail.evaluateAll((items) => items.map((i) => i.getAttribute('data-kind')))).toEqual(
    ['place', 'searching', 'widening', 'widening', 'widening', 'widening', 'gap'],
  );
  // Both ways at once: the need near the person, and the same need farther out.
  const said = page.getByTestId('agent-trail');
  for (const step of ['Tried Transportation nearby', 'Tried general help nearby', 'Searched within 10 mi', 'Searched farther away']) {
    await expect(said).toContainText(step);
  }
  // The last resort: a person at 211, with the session id to hand over.
  const handoff = page.getByTestId('handoff-211');
  await expect(handoff.getByTestId('call-211')).toHaveAttribute('href', 'tel:211');
  await expect(handoff.getByTestId('session-id')).toContainText(/[0-9A-Z]{4}-[0-9A-Z]{4}/);
  // Nothing fits, so what is listed is not called relevant.
  await expect(page.getByTestId('results-count')).toContainText('that may refer you on');
  await expect(page.getByTestId('result').first()).toBeVisible(); // what came back, to refer on
  const plan = await openPlan(page);
  const signal = plan.getByTestId('plan-signals').locator('[data-kind="service_gap"]');
  await expect(signal).toContainText('Help Moving My Things');
  await expect(signal).toContainText('area: 98101');
  await expect(plan.getByTestId('case-notes')).toContainText('Possible service gap');
});

test('a need already covered by a service in the plan is skipped: Next becomes Finish', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('next-need')).toContainText('Finding a Job');
  // Rent is covered: a program in the plan (the first add opens the plan; close it).
  await page.getByTestId('result-open').first().click();
  await page.getByTestId('result-add').first().click();
  await expect(page.getByTestId('care-plan-sheet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('care-plan-sheet')).toHaveCount(0);
  // Jobs next, from its tab. Rent waits, but it is covered: nothing is left to go to.
  await page.getByTestId('need-steps').locator('[data-need="N-WRK-01"] button').click();
  await page.getByTestId('skip-place').click();
  await expect(page.getByTestId('next-need')).toContainText('Finish');
});

test('when the results come, the steps fold into "Results found", and the agent\'s words take the space', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('results-ready')).toContainText('Results found');
  await expect(page.getByTestId('results-ready')).toHaveCount(0, { timeout: 4000 });
  const words = page.getByTestId('narration');
  await expect(words).toContainText('Thank you for your service');
  await expect(words).toHaveCSS('font-size', '18px');
});

test('the ack shows first, before any card, and the reply does not repeat it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  const ack = page.getByText('Thank you for telling me. I am looking for help for you now.');
  await expect(ack).toBeVisible();
  // The model is still reading: no list yet.
  await expect(page.getByTestId('result')).toHaveCount(0);
  await expect(page.getByTestId('result')).toHaveCount(4);
  // The reply takes the ack's place: one line from the agent at a time.
  await expect(page.getByText(/Thank you for your service/)).toBeVisible();
  await expect(ack).toHaveCount(0);
});

test('urgency sets the order, one need at a time, after a ZIP code', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Home from hospital' }).click();
  // In-home care comes to her: code asks where before any search.
  await expect(page.getByTestId('ask-place')).toContainText('Where do you live?');
  // Nothing to match until it is answered.
  await expect(page.getByTestId('results-active')).toHaveCount(0);

  await answerPlace(page, '99201');
  await expect(page.getByTestId('results-active')).toHaveAttribute('data-need', 'N-DLC-01');
  await expect(page.getByTestId('care-plan-map')).toHaveAttribute('data-area', '99201 — Spokane, WA');
  await page.getByTestId('next-need').click();
  await expect(page.getByTestId('results-query')).toContainText('meal delivery seniors');
  await page.getByTestId('next-need').click();
  await expect(page.getByTestId('results-query')).toContainText('walker');
  await expect(page.locator('[data-testid="need-step"][data-status="done"]')).toHaveCount(2);

  const plan = await openPlan(page);
  await expect(plan.getByTestId('plan-need')).toHaveCount(3);
  await expect(plan.locator('[data-need="N-DLC-01"]')).toContainText('Today');
  await expect(plan.locator('[data-need="N-DLC-04"]')).toContainText('Ongoing');
  await expect(plan.locator('[data-need="N-DLC-01"]').getByTestId('need-status')).toHaveText('Done');
});

test('the emergency question is a card at once, and a popup once the agent agrees', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Not safe at home' }).click();

  // V2's classifier answers first, and can be noisy: its question is a card that blocks
  // nothing, with the hotlines, until the agent agrees there is a risk.
  const card = page.getByTestId('emergency').first();
  await expect(card).toContainText('Are you or someone else in danger right now?');
  await expect(card.getByRole('link', { name: /Call 988/ })).toHaveAttribute('href', 'tel:988');
  // The agent heard a safety need: now it is the popup.
  const popup = page.getByTestId('emergency-popup');
  await expect(popup).toBeVisible({ timeout: 10_000 });
  await expect(popup).toContainText('Are you or someone else in danger right now?');
  await expect(popup.getByRole('link', { name: /Call 988/ })).toHaveAttribute('href', 'tel:988');
  await expect(popup.getByRole('link', { name: /Call 911/ })).toHaveAttribute('href', 'tel:911');

  await popup.getByRole('button', { name: 'Yes, I am in danger' }).click();
  // The numbers stay on screen while the tap waits.
  await expect(page.getByTestId('emergency').first()).toContainText('Call 988');

  // Then V2's hotline card, and the results searched with U-0. Safety never waits for a place.
  // It comes with the U-0 search the held tap starts: after two scripted delays.
  const danger = page.getByTestId('emergency-popup');
  await expect(danger).toContainText('If you are in danger, call now.', { timeout: 10_000 });
  await danger.getByRole('button', { name: 'Continue to results' }).click();
  await expect(page.getByTestId('emergency').first()).toContainText('Call 988');
  await expect(page.getByTestId('result').first()).toBeVisible();
  // The list never waited for a place. Now the place is offered, to find what is closest.
  const offer = page.getByTestId('ask-place');
  await expect(offer).toContainText('Want places closest to you?');
  await expect(offer).toContainText('The numbers above are open now.');
  await expect(offer.getByTestId('skip-place')).toHaveText('Keep this list');
  await expect(page.getByTestId('result').first()).toBeVisible();
  // One safety question, answered once.
  await expect(page.getByTestId('emergency-popup')).toHaveCount(0);
  const plan = await openPlan(page);
});

test('a soft emergency question is a card, not a popup', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Shutoff notice' }).click();
  const card = page.getByTestId('emergency');
  await expect(card).toHaveAttribute('data-soft', 'true');
  await expect(page.getByTestId('emergency-popup')).toHaveCount(0);
  // One quiet line: closing it skips the question.
  await card.getByTestId('emergency-skip').click();
  await expect(page.getByTestId('result').first()).toContainText('Emergency Energy Assistance');
});

test('when the model is not sure, it asks in its own words, and a tap made mid-run is held', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Not sure' }).click();
  const followups = page.getByTestId('followups');
  await expect(followups).toContainText('What do you need help with most?');
  // Each question has its own empty box for an answer in the person's words.
  await expect(followups.getByTestId('followup-other')).toHaveCount(1);
  // The run is still going (its last step takes a moment): the tap waits.
  await followups.getByRole('button', { name: 'Money for food' }).click();
  // A tap answers it at once: the question leaves and says what was saved, and the answer
  // stays beside the person's words. It goes when the agent is free.
  await expect(followups.getByTestId('followups-saved')).toContainText('Money for food');
  await expect(page.getByTestId('said-more')).toContainText('Money for food');
  // Then it goes as the next run's input. Food is met at a place: code asks where.
  // Answered, the question leaves. Food is met at a place: code asks where.
  await expect(page.getByTestId('followups')).toHaveCount(0);
  await expect(page.getByTestId('ask-place')).toBeVisible();
  await answerPlace(page, '99201');
  // A virtual service is on the list, plainly marked, and the map says why it has no pin.
  const online = page.locator('[data-testid="result"][data-resource-id="fixture-031"]');
  await expect(online).toHaveAttribute('data-virtual', 'true');
  await expect(online.getByTestId('result-virtual')).toContainText('Virtual');
  await online.getByTestId('result-open').click();
  await expect(online.getByTestId('result-details')).toBeVisible();
  await expect(online.getByRole('link', { name: 'Directions' })).toHaveCount(0);
  await expect(page.getByTestId('care-plan-map')).toHaveAttribute('data-virtual', '1');
  const plan = await openPlan(page);
  await expect(plan.locator('[data-need="N-FOD-01"]')).toBeVisible();
});

test('own words in a follow-up are a new message', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Not sure' }).click();
  const followups = page.getByTestId('followups');
  await expect(followups).toBeVisible();
  await followups.getByTestId('followup-other').fill('Where is the WIC office?');
  await followups.getByTestId('followup-other').press('Enter');
  // A WIC office is a place to go: searching without a place still works.
  await page.getByTestId('skip-place').click();
  await expect(page.getByTestId('result').first()).toContainText('WIC Clinic');
  await expect(page.getByTestId('ask-place')).toHaveCount(0);
  await expect(page.getByTestId('stage-place')).toContainText('Anywhere');
  const plan = await openPlan(page);
});

test('a typed message works the same as a starter', async ({ page }) => {
  await page.goto('/');
  const input = page.getByRole('textbox').first();
  await input.fill('Where is the WIC office?');
  await input.press('Enter');
  await answerPlace(page, '98101');
  await expect(page.getByTestId('result').first()).toContainText('WIC Clinic');
});

test('one service at two offices: pick the easiest from the map, the agent\'s question, or the list', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'WIC office' }).click();
  await answerPlace(page, '98101');
  const row = page.locator('[data-testid="result"][data-location-ids~="fixture-024"]');
  await row.getByTestId('result-open').click();
  await expect(row.getByTestId('result-location')).toHaveCount(2);
  await expect(row.getByTestId('result-locations')).toContainText('2 locations');
  // The office nearest the person's area is the one the list shows first.
  await expect(row).toHaveAttribute('data-resource-id', 'fixture-024');
  // A chip picks the other office, with no model call.
  await row.locator('[data-testid="result-location"][data-resource-id="fixture-020"]').click();
  await expect(row).toHaveAttribute('data-resource-id', 'fixture-020');
  // The agent asks which office; its question follows the list, so the map stays put.
  await expect(page.getByTestId('followups')).toContainText('Which one is easiest for you to get to?');
  // The other office is a light, numbered pin.

  // The map: every layer was accepted, a pin answers the mouse and lifts its row, and the
  // other office's pin offers "Use this location".
  const map = page.getByTestId('care-plan-map');
  // Centred, so no pin sits under the sticky header.
  await map.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(800); // the map settles before its pins are read
  await expect(map).toHaveAttribute('data-layers', /care-plan-sites-step .*care-plan-sites-alt care-plan-sites-active care-plan-sites-rank/);
  await expect(map).toHaveAttribute('data-pins', /fixture-024@/);
  const pins = (await map.getAttribute('data-pins'))!.split(' ');
  const [x, y] = pins.find((p) => p.startsWith('fixture-024@'))!.split('@')[1].split(',').map(Number);
  const box = (await map.boundingBox())!;
  await page.mouse.move(box.x + x, box.y + y);
  await expect(page.getByTestId('map-tooltip')).toContainText('WIC Clinic');
  await expect(page.getByTestId('map-tooltip')).toContainText('Another location of #1');
  await expect(row).toHaveAttribute('data-highlighted', 'true');
  // A tap on the other office's pin makes it the one the list shows, and opens its row.
  await page.mouse.click(box.x + x, box.y + y);
  await expect(row).toHaveAttribute('data-resource-id', 'fixture-024');
  await expect(row.getByTestId('result-details')).toBeVisible();

  // The agent asks too; a tap picks in code, held until the run ends.
  const question = page.getByTestId('followups').first();
  await expect(question).toContainText('Which one is easiest for you to get to?');
  await question.getByRole('button', { name: 'Olympia' }).click();
  await expect(row).toHaveAttribute('data-resource-id', 'fixture-020');

  // The list's chips pick too, with no model call; Add adds the office shown.
  if (!(await row.getByTestId('result-details').isVisible())) await row.getByTestId('result-open').click();
  await row.locator('[data-testid="result-location"][data-resource-id="fixture-024"]').click();
  await expect(row).toHaveAttribute('data-resource-id', 'fixture-024');
  await row.getByTestId('result-add').click();
  const plan = page.getByTestId('care-plan-sheet'); // the first add opens it
  await expect(plan.getByTestId('plan-resource')).toContainText('Seattle office');
});

test('after the list, the corner offers refining questions once, and its X closes it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'WIC office' }).click();
  await answerPlace(page, '98101');
  await expect(page.getByTestId('result').first()).toBeVisible();
  const refine = page.getByTestId('refine');
  // One question at a time: while the agent's question about the two offices waits under the
  // need, the corner holds no refining questions beside it.
  const office = page.getByTestId('followups').first();
  await expect(office).toContainText('Which one is easiest for you to get to?');
  await expect(refine).toHaveCount(0);
  // Answered, the next list offers them.
  await office.getByRole('button', { name: 'Olympia' }).click();
  await expect(refine).toContainText('We may be able to find better help.');
  await expect(refine).toContainText('2 quick questions');
  // The corner holds one card at a time: no 211 handoff beside it.
  await expect(page.getByTestId('handoff-211')).toHaveCount(0);
  // Closed, the questions show only on a tap.
  await expect(refine.getByTestId('followups')).toHaveCount(0);
  await refine.getByTestId('refine-open').click();
  await expect(refine.getByTestId('followups')).toContainText('Who is the WIC help for?');
  await expect(refine.getByTestId('followups')).toContainText('Is anything else hard right now?');
  // One answer of two sends nothing yet: the card stays, with the other question.
  await refine.getByRole('button', { name: 'My child under 5' }).click();
  await expect(refine).toBeVisible();
  await expect(refine.getByTestId('followups')).toContainText('Is anything else hard right now?');
  await expect(refine).toContainText('Saved: My child under 5');
  await refine.getByRole('button', { name: 'Close' }).click();
  await expect(refine).toHaveCount(0);
});

test('once every need has a service, the corner offers the PDF and what to look at next', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'WIC office' }).click();
  await answerPlace(page, '98101');
  await page.getByTestId('result-open').first().click();
  await page.getByTestId('result-add').first().click();
  // The first add opens the plan; the agent then closes the plan in the same run.
  await expect(page.getByTestId('care-plan-sheet')).toBeVisible();
  await closePlan(page);
  const ready = page.getByTestId('plan-ready');
  await expect(ready).toContainText('Your care plan is ready.');
  // The refining questions give way: the corner holds one card.
  await expect(page.getByTestId('refine')).toHaveCount(0);
  // Looking further: a broadening choice, and a question answered in the person's own words.
  await expect(ready).toContainText('After WIC, would help paying for groceries every month help too?');
  await expect(ready.getByPlaceholder('Type your answer…')).toBeVisible();
  const download = page.waitForEvent('download');
  await ready.getByTestId('plan-ready-pdf').click();
  expect((await download).suggestedFilename()).toMatch(/^care-plan-.*\.pdf$/);
  // A yes adds that need to the plan, to work on next.
  await ready.getByRole('button', { name: 'Yes, money for food' }).click();
  // Two questions go together: the other is left blank, so the answer goes on Send.
  await ready.getByTestId('followups-send').click();
  await expect(page.getByTestId('need-steps').locator('[data-need="N-FOD-01"]')).toBeVisible();
});

test('new chat starts over: an empty screen and a fresh care plan on the server', async ({ page }) => {
  await page.goto('/');
  const newChat = page.getByTestId('new-chat');
  await expect(newChat).toBeDisabled(); // nothing to clear yet
  await page.getByRole('button', { name: 'The veteran' }).click();
  await expect(page.getByTestId('result')).toHaveCount(4);
  await page.getByTestId('result-open').first().click();
  await page.getByTestId('result-add').first().click();
  await expect(page.getByTestId('plan-count')).toHaveText('1');
  await closePlan(page);

  await newChat.click();
  await expect(page.getByTestId('starters')).toBeVisible();
  await expect(page.getByTestId('result')).toHaveCount(0);
  await expect(page.getByTestId('need-steps')).toHaveCount(0);
  await expect(page.getByTestId('care-plan-map')).toHaveCount(0);
  let plan = await openPlan(page);
  await expect(plan.getByTestId('plan-need')).toHaveCount(0);
  await closePlan(page);

  // The next conversation does not inherit the old one's needs.
  await page.getByRole('button', { name: 'WIC office' }).click();
  await page.getByTestId('skip-place').click();
  await expect(page.getByTestId('result').first()).toBeVisible();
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