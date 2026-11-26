import { expect, test } from '@playwright/test';

// One browser test per scripted scenario. No keys: scripted model, recorded V2 answers.

test('the veteran: a carousel of options per need, then a care plan built from them', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();

  const groups = page.getByTestId('resource-group');
  await expect(groups).toHaveCount(2);
  await expect(groups.first().getByTestId('group-query')).toContainText('rent assistance job search help veterans');

  // Results are a carousel of options. The picked option's card shows below it.
  const home = groups.first();
  const options = home.getByTestId('resource-option');
  await expect(options).toHaveCount(4);
  await expect(options.first()).toHaveAttribute('aria-checked', 'true');
  await expect(options.first()).toContainText('Option 1 of 4');
  await expect(options.first()).toContainText('Covers all 2 of your needs');
  const card = home.getByTestId('resource-card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Veterans Housing and Employment Program');
  await expect(card.getByTestId('matched-needs')).toContainText('Keeping My Home');
  await expect(card.getByTestId('matched-needs')).toContainText('Finding a Job');

  // Call and Directions are plain links; they do not go through the agent.
  await expect(card.getByRole('link', { name: 'Call' })).toHaveAttribute('href', /^tel:\d+/);
  await expect(card.getByRole('link', { name: 'Directions' })).toHaveAttribute(
    'href',
    /^https:\/\/www\.google\.com\/maps\/dir\//,
  );

  // The plan shows each need with its urgency and V2's echo.
  const plan = page.getByTestId('care-plan');
  await expect(plan.getByTestId('plan-need')).toHaveCount(2);
  await expect(plan.getByTestId('plan-need').first()).toContainText('Ongoing');
  await expect(plan.getByTestId('intent-echo').first()).toContainText('caller · use');
  await expect(plan.getByTestId('coming-soon')).toContainText('Military service: Veteran');
  await expect(plan.getByTestId('case-notes')).toContainText('Out of work for months');

  // Add: the card and the option say so, and the plan lists it.
  await card.getByTestId('add-to-plan').click();
  await expect(card.getByTestId('add-to-plan')).toHaveText(/Added/);
  await expect(options.first()).toContainText('In your plan');
  await expect(plan.getByTestId('plan-resource')).toHaveCount(1);
  await expect(plan.getByTestId('plan-resource')).toContainText('Veterans Housing and Employment Program');

  // Details opens a drawer with the source 211.
  await card.getByRole('button', { name: 'Details' }).click();
  const details = page.getByTestId('resource-details');
  await expect(details).toContainText('Washington 211');
  await page.keyboard.press('Escape');

  // Picking another option shows its card. The arrow keys and the buttons work too.
  await options.nth(2).click();
  await expect(options.nth(2)).toHaveAttribute('aria-checked', 'true');
  await expect(card).toContainText('Emergency Rent Assistance');
  await expect(card.getByTestId('matched-needs')).not.toContainText('Finding a Job');
  await page.keyboard.press('ArrowRight');
  await expect(options.nth(3)).toHaveAttribute('aria-checked', 'true');
  await home.getByRole('button', { name: 'Previous option' }).click();
  await expect(options.nth(2)).toHaveAttribute('aria-checked', 'true');

  // Dismiss takes the option out of the carousel, and the next one is picked.
  await card.getByTestId('dismiss').click();
  await expect(options).toHaveCount(3);
  await expect(home.locator('[data-resource-id="fixture-004"]')).toHaveCount(0);
  await expect(card).toHaveCount(1);

  // Remove takes it out of the plan again.
  await plan.getByRole('button', { name: /^Remove / }).click();
  await expect(plan.getByTestId('plan-resource')).toHaveCount(0);

  // Every V2 call is listed with its URL, and no key is in it.
  await plan.getByText(/V2 calls/).click();
  await expect(plan.getByTestId('v2-calls')).toContainText('needs=N-HOU-02%2CN-WRK-01');
  await expect(plan.getByTestId('v2-calls')).not.toContainText('x-api-key=');
});

test('the ack shows first, before any card, and the reply does not repeat it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();
  const ack = page.getByText('Thank you for telling me. I am looking for help for you now.');
  await expect(ack).toBeVisible();
  // The model is still reading: no card yet.
  await expect(page.getByTestId('resource-group')).toHaveCount(0);
  await expect(page.getByTestId('resource-group')).toHaveCount(2);
  await expect(page.getByText(/Thank you for your service/)).toBeVisible();
  await expect(ack).toHaveCount(1);
});

test('two urgency levels make two groups of calls', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Home from hospital' }).click();
  await expect(page.getByTestId('resource-group')).toHaveCount(3);
  const plan = page.getByTestId('care-plan');
  await expect(plan.getByTestId('plan-need')).toHaveCount(3);
  await expect(plan.locator('[data-need="N-DLC-01"]')).toContainText('Today');
  await expect(plan.locator('[data-need="N-DLC-04"]')).toContainText('Ongoing');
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
  await expect(page.getByTestId('resource-group')).toHaveCount(0);

  await popup.getByRole('button', { name: 'Yes, I am in danger' }).click();
  // The numbers stay on screen while the tap waits.
  await expect(page.getByTestId('emergency').first()).toContainText('Call 988');

  // Then V2's hotline card, and the results searched with U-0.
  const danger = page.getByTestId('emergency-popup');
  await expect(danger).toContainText('If you are in danger, call now.');
  await danger.getByRole('button', { name: 'Continue to results' }).click();
  await expect(page.getByTestId('emergency').first()).toContainText('Call 988');
  await expect(page.getByTestId('resource-group')).toHaveCount(2);
  await page.getByTestId('care-plan').getByText(/V2 calls/).click();
  await expect(page.getByTestId('v2-calls')).toContainText('urgency=U-0');
});

test('a soft emergency question is a card, not a popup', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Shutoff notice' }).click();
  const card = page.getByTestId('emergency');
  await expect(card).toHaveAttribute('data-soft', 'true');
  await expect(page.getByTestId('emergency-popup')).toHaveCount(0);
  await card.getByRole('button', { name: 'No, I am safe, I need help today' }).click();
  await expect(page.getByTestId('resource-group')).toHaveCount(1);
  await expect(page.getByTestId('resource-card').first()).toContainText('Emergency Energy Assistance');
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
  // Then it goes as the next run's input: the plan is refined with no new words.
  await expect(followups.getByTestId('followups-status')).toContainText('sent');
  await expect(page.getByTestId('resource-group')).toHaveCount(1);
  await expect(page.getByTestId('care-plan').locator('[data-need="N-FOD-01"]')).toBeVisible();
  await page.getByTestId('care-plan').getByText(/V2 calls/).click();
  await expect(page.getByTestId('v2-calls').getByText(/Emergency check/)).toHaveCount(1);
});

test('own words in a follow-up are a new message', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Not sure' }).click();
  const followups = page.getByTestId('followups');
  await expect(followups).toBeVisible();
  await followups.getByLabel('In your own words').fill('Where is the WIC office?');
  await followups.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByTestId('resource-card').first()).toContainText('WIC Clinic');
  await page.getByTestId('care-plan').getByText(/V2 calls/).click();
  await expect(page.getByTestId('v2-calls').getByText(/Emergency check/)).toHaveCount(2);
});

test('a typed message works the same as a starter', async ({ page }) => {
  await page.goto('/');
  const input = page.getByRole('textbox').first();
  await input.fill('Where is the WIC office?');
  await input.press('Enter');
  await expect(page.getByTestId('resource-group')).toHaveCount(1);
  await expect(page.getByTestId('resource-card').first()).toContainText('WIC Clinic');
});

test('new chat starts over: an empty screen and a fresh care plan on the server', async ({ page }) => {
  await page.goto('/');
  const newChat = page.getByTestId('new-chat');
  await expect(newChat).toBeDisabled(); // nothing to clear yet
  await page.getByRole('button', { name: 'The veteran' }).click();
  const plan = page.getByTestId('care-plan');
  await expect(plan.getByTestId('plan-need')).toHaveCount(2);
  await page.getByTestId('add-to-plan').first().click();
  await expect(plan.getByTestId('plan-resource')).toHaveCount(1);

  await newChat.click();
  await expect(page.getByTestId('starters')).toBeVisible();
  await expect(page.getByTestId('resource-group')).toHaveCount(0);
  await expect(plan.getByTestId('plan-need')).toHaveCount(0);
  await expect(plan.getByTestId('v2-calls')).toHaveCount(0);

  // The next conversation does not inherit the old one's needs.
  await page.getByRole('button', { name: 'WIC office' }).click();
  await expect(page.getByTestId('resource-group')).toHaveCount(1);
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
  await expect(page.getByTestId('resource-group')).toHaveCount(1);
});
