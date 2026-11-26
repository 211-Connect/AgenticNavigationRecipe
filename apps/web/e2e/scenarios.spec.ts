import { expect, test } from '@playwright/test';

// One browser test per scripted scenario. No keys: scripted model, recorded V2 answers.

test('the veteran: cards grouped by need, then a care plan built from them', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'The veteran' }).click();

  const groups = page.getByTestId('resource-group');
  await expect(groups).toHaveCount(2);
  await expect(groups.first().getByTestId('group-query')).toContainText('rent assistance job search help veterans');

  // Three cards at a time, with "Show more".
  const home = groups.first();
  await expect(home.getByTestId('resource-card')).toHaveCount(3);
  const first = home.getByTestId('resource-card').first();
  await expect(first).toContainText('Veterans Housing and Employment Program');
  await expect(first.getByTestId('matched-needs')).toContainText('Keeping My Home');
  await expect(first.getByTestId('matched-needs')).toContainText('Finding a Job');

  // Call and Directions are plain links; they do not go through the agent.
  await expect(first.getByRole('link', { name: 'Call' })).toHaveAttribute('href', /^tel:\d+/);
  await expect(first.getByRole('link', { name: 'Directions' })).toHaveAttribute(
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

  // Add: the card says so and the plan lists it.
  await first.getByTestId('add-to-plan').click();
  await expect(first.getByTestId('add-to-plan')).toHaveText(/Added/);
  await expect(plan.getByTestId('plan-resource')).toHaveCount(1);
  await expect(plan.getByTestId('plan-resource')).toContainText('Veterans Housing and Employment Program');

  // Details opens a drawer with the source 211.
  await first.getByRole('button', { name: 'Details' }).click();
  const details = page.getByTestId('resource-details');
  await expect(details).toContainText('Washington 211');
  await page.keyboard.press('Escape');

  // Dismiss hides the card.
  const third = home.getByTestId('resource-card').nth(2);
  const dismissed = await third.getAttribute('data-resource-id');
  await third.getByTestId('dismiss').click();
  await expect(page.locator(`[data-testid="resource-group"] >> nth=0`).locator(`[data-resource-id="${dismissed}"]`)).toHaveCount(0);

  // Remove takes it out of the plan again.
  await plan.getByRole('button', { name: /^Remove / }).click();
  await expect(plan.getByTestId('plan-resource')).toHaveCount(0);

  // Every V2 call is listed with its URL, and no key is in it.
  await plan.getByText(/V2 calls/).click();
  await expect(plan.getByTestId('v2-calls')).toContainText('needs=N-HOU-02%2CN-WRK-01');
  await expect(plan.getByTestId('v2-calls')).not.toContainText('x-api-key=');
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
  // It comes first: no cards yet.
  await expect(page.getByTestId('resource-group')).toHaveCount(0);

  await popup.getByRole('button', { name: 'Yes, I am in danger' }).click();

  // The hotlines stay on screen, and the results follow.
  const danger = page.getByTestId('emergency-popup');
  await expect(danger).toContainText('If you are in danger, call now.');
  await danger.getByRole('button', { name: 'Continue to results' }).click();
  await expect(page.getByTestId('emergency').first()).toContainText('Call 988');
  await expect(page.getByTestId('resource-group')).toHaveCount(1);
  await expect(page.getByTestId('v2-calls')).toBeAttached();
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

test('when the model is not sure, the question from V2 is tap-to-answer', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Not sure' }).click();
  const question = page.getByTestId('question');
  await expect(question).toContainText('What do you need help with?');
  await expect(question).toContainText('48 services');
  await question.getByRole('button', { name: /Money for Food/ }).click();
  await question.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByTestId('resource-group')).toHaveCount(1);
  await expect(page.getByTestId('care-plan').locator('[data-need="N-FOD-01"]')).toContainText('you picked this');
});

test('a typed message works the same as a starter', async ({ page }) => {
  await page.goto('/');
  const input = page.getByRole('textbox').first();
  await input.fill('Where is the WIC office?');
  await input.press('Enter');
  await expect(page.getByTestId('resource-group')).toHaveCount(1);
  await expect(page.getByTestId('resource-card').first()).toContainText('WIC Clinic');
});
