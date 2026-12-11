import { test, expect } from '@playwright/test';
import { login } from './auth';

// Full-stack smoke test: login → send a message → the real agent responds and
// the UI renders an assistant reply. Local-only; needs a configured dev server.
test.describe('chat (full-stack)', () => {
  test('login, send a message, and render an assistant response', async ({ page }) => {
    await login(page);

    // The composer textarea (default placeholder "Ask about your data...").
    const composer = page.getByPlaceholder(/ask about your data/i).or(page.locator('textarea').last());
    await expect(composer).toBeVisible();

    await composer.fill('In one sentence, what kind of questions can you help me answer?');
    await composer.press('Enter');

    // The user message should appear immediately.
    await expect(page.getByText('In one sentence, what kind of questions')).toBeVisible();

    // The agent's assistant bubble renders markdown into a `.prose` container.
    // Generous timeout — a real Opus turn can take a while.
    const assistantContent = page.locator('.prose').last();
    await expect(assistantContent).toBeVisible({ timeout: 4 * 60 * 1000 });
    await expect(assistantContent).not.toBeEmpty();
  });
});
