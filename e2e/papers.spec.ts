import { test, expect, type Page } from '@playwright/test';
import { login } from './auth';

// Two people in one paper: what one types shows up for the other, live, and a
// comment one starts appears in the other's panel. Local-only, like chat.spec:
// needs a running dev server with a database (no LLM or warehouse needed).
test.describe('papers (full-stack)', () => {
  async function openPaper(page: Page, url: string) {
    await page.goto(url);
    await expect(page.locator('.ProseMirror')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Saved|View only/)).toBeVisible({ timeout: 60_000 });
  }

  test('edits and comments sync between two browsers', async ({ browser }) => {
    const alice = await (await browser.newContext()).newPage();
    const bob = await (await browser.newContext()).newPage();
    await login(alice);
    await login(bob);

    const res = await alice.request.post('/api/papers', { data: { title: 'E2E collaboration' }, headers: { origin: new URL(alice.url()).origin } });
    expect(res.ok()).toBe(true);
    const { id } = await res.json();
    const url = `/paper/${id}`;
    await openPaper(alice, url);
    await openPaper(bob, url);

    const marker = `typed by alice ${Date.now()}`;
    await alice.locator('.ProseMirror').click();
    await alice.keyboard.type(marker);
    await expect(bob.locator('.ProseMirror')).toContainText(marker, { timeout: 10_000 });

    // Bob replies in the document; Alice sees it.
    await bob.locator('.ProseMirror').click();
    await bob.keyboard.press('End');
    await bob.keyboard.press('Enter');
    await bob.keyboard.type('and bob answered');
    await expect(alice.locator('.ProseMirror')).toContainText('and bob answered', { timeout: 10_000 });

    // Alice comments on her text; the thread reaches Bob's panel.
    await alice.locator('.ProseMirror p').first().dblclick();
    await alice.getByRole('button', { name: 'Comment' }).click();
    await alice.getByPlaceholder(/Comment, @email/).fill('Is this right?');
    await alice.getByPlaceholder(/Comment, @email/).press('Meta+Enter');
    await bob.getByRole('button', { name: 'Comments' }).click();
    await expect(bob.getByText('Is this right?')).toBeVisible({ timeout: 15_000 });

    await alice.request.delete(`/api/papers/${id}`, { headers: { origin: new URL(alice.url()).origin } });
  });
});
