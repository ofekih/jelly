import { execFileSync } from 'node:child_process';
import { expect, Page, test } from '@playwright/test';

// The seeded Restaurants list, #1 first (scripts/emulator/seed.ts)
const SEEDED = ['Noodle Bar Uno', 'Casa Verde', 'Golden Dumpling House', 'Trattoria Sole', 'Burger Lab', 'Pho Corner'];
const ME = 'test-sam';
const FIRESTORE = 'http://127.0.0.1:8080/v1/projects/demo-jelly-dev/databases/(default)/documents';

test.beforeEach(async ({ page }) => {
  execFileSync('npx', ['tsx', 'scripts/emulator/seed.ts'], { stdio: 'ignore' });
  await page.goto('/');
  await expect(page.getByTitle(/^Signed in as sam@jelly\.test/)).toBeVisible();
  await expect(page.getByText('Noodle Bar Uno')).toBeVisible();
});

async function rankedNames(page: Page): Promise<string[]> {
  const text = await page.locator('main').innerText();
  return SEEDED.filter((name) => text.includes(name)).sort((a, b) => text.indexOf(a) - text.indexOf(b));
}

const backButton = (page: Page, label: string) => page.getByRole('button', { name: label, exact: true });

test('side-by-side: ‹ Rating goes back to the rating sheet, ‹ Back undoes a pick, and the phone Back does the same', async ({ page }) => {
  await page.getByText('Golden Dumpling House').click();
  await page.getByRole('button', { name: 'Re-rank in Restaurants' }).click();
  await page.getByRole('button', { name: 'Incredible', exact: true }).click();

  const prompt = page.getByText(/which do you prefer/i);
  await expect(prompt).toBeVisible();
  await backButton(page, 'Back to Rating').click();
  await expect(prompt).toBeHidden();
  await expect(page.getByText('Re-rank in Restaurants')).toBeVisible();

  // Rate again, pick once, then take it back
  await page.getByRole('button', { name: 'Incredible', exact: true }).click();
  await expect(prompt).toBeVisible();
  const first = await page.getByRole('button', { name: /Tap to pick →/ }).innerText();
  await page.getByRole('button', { name: /Golden Dumpling House.*Tap to pick/ }).click();
  await expect(backButton(page, 'Back')).toBeVisible();
  await backButton(page, 'Back').click();
  await expect(backButton(page, 'Back to Rating')).toBeVisible();
  expect(await page.getByRole('button', { name: /Tap to pick →/ }).innerText()).toBe(first);

  // The phone's Back: same as ‹ Rating, then back to the spot it came from
  await page.goBack();
  await expect(page.getByText('Re-rank in Restaurants')).toBeVisible();
  await expect(backButton(page, 'Back to Details')).toBeVisible();
  await backButton(page, 'Back to Details').click();
  await expect(page.getByRole('heading', { name: 'Your ranking', exact: true })).toBeVisible();
  expect(await rankedNames(page)).toEqual(SEEDED);
});

test('after the last pick, Back on the review step takes the ranking back and reopens that pick', async ({ page }) => {
  await page.getByText('Golden Dumpling House').click();
  await page.getByRole('button', { name: 'Re-rank in Restaurants' }).click();
  await page.getByRole('button', { name: 'Incredible', exact: true }).click();
  const prompt = page.getByText(/which do you prefer/i);
  await expect(prompt).toBeVisible();
  let lastOpponent = '';
  while (await prompt.isVisible()) {
    lastOpponent = await page.getByRole('button', { name: /Tap to pick →/ }).innerText();
    await page.getByRole('button', { name: /Golden Dumpling House.*Tap to pick/ }).click();
    await page.waitForTimeout(250);
  }
  const reviewStep = page.getByTestId('review-prompt');
  await expect(reviewStep.getByText('Leave a review?')).toBeVisible();
  expect((await rankedNames(page))[0]).toBe('Golden Dumpling House');

  await reviewStep.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(reviewStep).toBeHidden();
  await expect(prompt).toBeVisible();
  expect(await page.getByRole('button', { name: /Tap to pick →/ }).innerText()).toBe(lastOpponent);
  expect(await rankedNames(page)).toEqual(SEEDED);

  // Close without picking: the list stays as it was, even after a reload
  await page.getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await expect(page.getByText('Noodle Bar Uno')).toBeVisible();
  expect(await rankedNames(page)).toEqual(SEEDED);
});

test('order check: Back undoes the last answer and asks it again', async ({ page }) => {
  test.slow();
  // Fresh answers say Pho Corner (#6) beat #2–#5: the list is out of order
  const now = Date.now();
  const res = await fetch(
    `${FIRESTORE}/users/${ME}/restaurants/seed_pho-corner__restaurants?updateMask.fieldPaths=comparisons`,
    {
      method: 'PATCH',
      headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          comparisons: {
            arrayValue: {
              values: ['casa-verde', 'golden-dumpling-house', 'trattoria-sole', 'burger-lab'].map((slug) => `seed_${slug}__restaurants`).map((id, i) => ({
                mapValue: { fields: { opponentId: { stringValue: id }, result: { integerValue: '1' }, at: { integerValue: String(now + i) } } },
              })),
            },
          },
        },
      }),
    }
  );
  expect(res.ok).toBe(true);
  await page.reload();
  await expect(page.getByText(/might be out of order/)).toBeVisible();
  await page.getByRole('button', { name: 'Check', exact: true }).click();

  const sheet = page.getByText(/which do you prefer/i);
  await expect(sheet).toBeVisible();
  // Nothing to undo yet: the top-left ‹ is there but hidden (the title doesn't move)
  await expect(backButton(page, 'Back').first()).toBeHidden();

  const cards = page.getByRole('button', { name: /Tap to pick/ });
  const pair = await cards.allInnerTexts();
  await page.getByRole('button', { name: /Pho Corner.*Tap to pick/ }).click();
  await expect(page.getByText(/Pho Corner now ranks above/)).toBeVisible();
  expect(await rankedNames(page)).not.toEqual(SEEDED);

  // The top-left ‹ Back
  await page.getByRole('button', { name: 'Back', exact: true }).last().click();
  await expect(page.getByText(/Undone:/)).toBeVisible();
  expect(await cards.allInnerTexts()).toEqual(pair);
  // The answer's own save can echo back for a moment before the restored order settles
  await expect.poll(() => rankedNames(page)).toEqual(SEEDED);

  // Answer again, then the phone's Back undoes it too; once nothing's left it closes
  const secondAnswerAt = new Date().toISOString();
  await page.getByRole('button', { name: /Pho Corner.*Tap to pick/ }).click();
  await expect(page.getByText(/Pho Corner now ranks above/)).toBeVisible();
  await page.goBack();
  await expect(page.getByText(/Undone:/)).toBeVisible();
  await page.goBack();
  await expect(sheet).toBeHidden();
  // Saved: the server has Pho Corner back at #6 since that answer (a reload before it lands would drop it)
  await expect
    .poll(
      async () => {
        const doc = await (await fetch(`${FIRESTORE}/users/${ME}/restaurants/seed_pho-corner__restaurants`, { headers: { Authorization: 'Bearer owner' } })).json();
        return doc.updateTime > secondAnswerAt ? doc.fields?.rankIndex?.integerValue : 'not yet';
      },
      { timeout: 15_000 }
    )
    .toBe('5');
  // Firestore resends saves it had queued when the page reloads right after them; let them settle
  await page.waitForTimeout(2500);
  await page.reload();
  await expect(page.getByText('Noodle Bar Uno')).toBeVisible();
  // The offline copy can show first; the server's order replaces it
  await expect.poll(() => rankedNames(page), { timeout: 15_000 }).toEqual(SEEDED);
});

test('Friends → Blend and a friend’s list go back to Friends; ✕ closes everything', async ({ page }) => {
  await page.getByTitle('Add or manage friends').click();
  const friends = page.getByRole('heading', { name: 'Friends on jelly' });
  await expect(friends).toBeVisible();
  await page.getByTitle(/^Blend lists with Riley/).click();
  await expect(friends).toBeHidden();
  await backButton(page, 'Back to Friends').click();
  await expect(friends).toBeVisible();

  // The phone's Back from the blend goes to Friends too
  await page.getByTitle(/^Blend lists with Riley/).click();
  await expect(friends).toBeHidden();
  await page.goBack();
  await expect(friends).toBeVisible();

  // A friend's list: its banner leads back to Friends
  await page.getByTitle(/^View Riley.*list/).click();
  await expect(page.getByText(/Riley’s lists/)).toBeVisible();
  await backButton(page, 'Back to Friends').click();
  await expect(friends).toBeVisible();
  await expect(page.getByText(/Riley’s lists/)).toBeHidden();

  // ✕ closes Friends; the phone's Back then has nothing of ours left to undo
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(friends).toBeHidden();
});

test('the phone Back closes sheets one at a time and leaves the page under them', async ({ page }) => {
  await page.getByRole('button', { name: /^Profile/ }).click();
  const profile = page.getByRole('region', { name: 'Profile' });
  await expect(profile.getByText('Your lists')).toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('heading', { name: 'Settings' });
  await expect(settings).toBeVisible();

  await page.goBack();
  await expect(settings).toBeHidden();
  await expect(profile).toBeVisible();
  await page.goBack();
  await expect(profile).toBeHidden();
  await expect(page.getByText('Noodle Bar Uno')).toBeVisible();
});
