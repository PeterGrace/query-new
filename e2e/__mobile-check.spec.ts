import { test, expect, type Page } from '@playwright/test';
import { login } from './auth';

/**
 * Mobile review aid — LOCAL ONLY, and not a gate.
 *
 * Walks the app at phone width, writes a screenshot per surface so a human can
 * flip through them, and logs a horizontal-overflow report for each one. Like
 * everything under `e2e/`, it needs a running dev server, a real database and
 * real credentials, so it never runs in CI (see the header of
 * `playwright.config.ts`). Treat a failure here as "go look at the screenshot",
 * not as a red build.
 *
 * The overflow assertion is deliberately narrow. `AppFrame` clips its column
 * with `overflow-x-hidden`, so `documentElement.scrollWidth` can no longer
 * exceed `clientWidth` no matter how wide a child is — asserting on it would
 * always pass. `getBoundingClientRect()` still reports true geometry, so the
 * `offenders` list below is the only live signal, and it only flags boxes that
 * escape the viewport with *nothing* clipping or scrolling them (portalled
 * menus, toasts, dialogs — the things that mount outside the app column).
 */
// Chromium emulation rather than devices['iPhone 13'], which pins webkit — not
// installed here (`npx playwright install chromium` is all the README asks for).
test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});

// Inside `test-results/`, which is already gitignored. Override with SHOT_DIR
// to collect a set somewhere else (see e2e/README.md).
const OUT = process.env.SHOT_DIR ?? 'test-results/mobile-shots';

type OverflowReport = {
  docWidth: number;
  scrollWidth: number;
  bodyScrollWidth: number;
  offenders: { tag: string; cls: string; right: number; width: number }[];
};

/** Names the widest escaping elements, so a failure points at a box. */
async function overflowReport(page: Page): Promise<OverflowReport> {
  return page.evaluate(() => {
    const docWidth = document.documentElement.clientWidth;
    const offenders: { tag: string; cls: string; right: number; width: number }[] = [];
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // Any ancestor that scrolls (a code block, a wide table) *or* clips
      // (`hidden`/`clip`) contains the overflow: the user can't pan the page
      // with it, so it isn't the bug this is looking for — clipped content is
      // the fix working. Either way, stop walking.
      //
      // The walk stops below `body` on purpose. `overflow-x: hidden` on
      // `html`/`body` propagates to the viewport instead of establishing a clip
      // box of its own, and this app sets it on `body` in globals.css — so
      // counting it would mark every element on every page as "contained" and
      // make the check vacuous.
      let contained = false;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const ov = getComputedStyle(p).overflowX;
        if (ov === 'auto' || ov === 'scroll' || ov === 'hidden' || ov === 'clip') {
          contained = true;
          break;
        }
      }
      if (contained) continue;
      // Rightward only: the history drawer is deliberately parked off-screen to
      // the left with a transform, which isn't pannable and isn't a defect.
      if (r.right > docWidth + 1) {
        offenders.push({
          tag: el.tagName.toLowerCase(),
          cls: (el.className?.toString?.() ?? '').slice(0, 120),
          right: Math.round(r.right),
          width: Math.round(r.width),
        });
      }
    }
    return {
      docWidth,
      scrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      offenders: offenders.slice(0, 8),
    };
  });
}

type Route = [name: string, path: string];

/** Surfaces with no id in the URL. */
const STATIC_ROUTES: Route[] = [
  ['landing', '/'],
  ['dashboard-list', '/dashboard'],
  ['settings', '/settings'],
  ['connections', '/settings/connections'],
  ['scheduled', '/settings/scheduled-queries'],
  ['workflows', '/workflows'],
  ['double-agent', '/double-agent'],
  ['usage', '/usage'],
];

/** `waitUntil: 'domcontentloaded'`, never `networkidle` — the app holds SSE streams open, so it never fires. */
async function visit(page: Page, path: string) {
  try {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
  } catch {
    await page.goto(path, { waitUntil: 'commit' }).catch(() => {});
  }
  await page.waitForTimeout(2500);
}

/** First matching link's href, or null if the surface has no data here. */
async function firstHref(page: Page, selector: string): Promise<string | null> {
  const link = page.locator(selector).first();
  try {
    // 'attached', not 'visible': the history drawer is off-screen at phone
    // width but its list is in the DOM, which is all we need to read an id.
    await link.waitFor({ state: 'attached', timeout: 15_000 });
  } catch {
    return null;
  }
  return link.getAttribute('href');
}

function skip(name: string, why: string) {
  console.log(`--- SKIP ${name}: ${why} (no fixture in this environment)`);
}

/**
 * Ids can't be hardcoded, so read them out of the running app. Every miss is a
 * logged skip: a dev box with no dashboards shouldn't fail the run, but it also
 * shouldn't look like the surface was checked.
 */
async function discoverRoutes(page: Page): Promise<Route[]> {
  const routes: Route[] = [];

  // /chat/<sessionId> — the history drawer lists conversations on '/'.
  await visit(page, '/');
  const chatHref = await firstHref(page, 'a[href^="/chat/"]');
  if (chatHref) routes.push(['chat-session', chatHref]);
  else skip('chat-session', 'no conversations in the history drawer');

  // /dashboard/<id> — the cards on the dashboard list are links.
  await visit(page, '/dashboard');
  const dashHref = await firstHref(page, 'a[href^="/dashboard/"]');
  if (dashHref) routes.push(['dashboard-detail', dashHref]);
  else skip('dashboard-detail', 'no dashboards on /dashboard');

  // /workflows/<id>/<sessionId> — two hops: pick an agent, then one of its runs.
  await visit(page, '/workflows');
  const wfHref = await firstHref(page, 'a[href^="/workflows/"]:not([href*="?"])');
  if (!wfHref) {
    skip('workflow-session', 'no agents on /workflows');
  } else {
    await visit(page, wfHref);
    const wfSessionHref = await firstHref(page, `a[href^="${wfHref}/"]`);
    if (wfSessionHref) routes.push(['workflow-session', wfSessionHref]);
    else skip('workflow-session', `no sessions under ${wfHref}`);
  }

  // /share/<id> — a share link is never linked from a page, so mint one through
  // the app's own API using the browser's authenticated context.
  if (!chatHref) {
    skip('share', 'needs a conversation to share');
  } else {
    const sessionId = chatHref.replace('/chat/', '');
    const res = await page.request.post('/api/share', { data: { sessionId } });
    const body = res.ok() ? await res.json().catch(() => null) : null;
    const shareId = body?.shareLink?.id;
    if (shareId) routes.push(['share', `/share/${shareId}`]);
    else skip('share', `POST /api/share returned ${res.status()}`);
  }

  return routes;
}

test('mobile sweep: screenshots + horizontal-overflow report', async ({ page }) => {
  await login(page);
  await page.waitForTimeout(1500);

  const routes = [...STATIC_ROUTES, ...(await discoverRoutes(page))];

  const failures: string[] = [];
  for (const [name, path] of routes) {
    await visit(page, path);
    const report = await overflowReport(page);
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
    console.log(`\n=== ${name} (${path}) ===`, JSON.stringify(report, null, 2));
    // Assert on `offenders`, not `scrollWidth`: see the header comment.
    if (report.offenders.length > 0) {
      failures.push(`${name} (${path}): ${JSON.stringify(report.offenders)}`);
    }
  }

  expect(failures, failures.join('\n')).toEqual([]);
});
