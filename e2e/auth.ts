import { expect, type Page } from '@playwright/test';

export const TEST_EMAIL = process.env.E2E_EMAIL ?? 'test@example.com';

/**
 * Log in through the real Credentials provider (dev login). Lands on the home
 * page with an authenticated session.
 */
export async function login(page: Page): Promise<void> {
  await page.goto('/login');
  await page.locator('#email').fill(TEST_EMAIL);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 });
  await expect(page).toHaveURL(/\/(chat\/.*)?$/);
}
