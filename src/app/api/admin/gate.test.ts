import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every admin-only API route gates on the shared requireAdmin()
// (src/lib/auth/require-admin.ts), so a change to who counts as an admin is
// made in one place. A route that calls isAdmin() itself, or keeps its own
// copy of the check, fails here.

const API = join(process.cwd(), 'src/app/api');

// Routes under api/admin that any signed-in user may call: isAdmin() only
// shapes the response.
const NOT_ADMIN_ONLY = new Set([
  // Tells the client whether to show admin UI; a member gets isAdmin: false, not a 403.
  'admin/status/route.ts',
]);

// Admin-only routes outside api/admin.
const ELSEWHERE = ['usage/route.ts'];

function adminRoutes(): string[] {
  const routes = readdirSync(join(API, 'admin'), { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('route.ts'))
    .map((path) => relative(API, join(API, 'admin', path)));
  return [...routes, ...ELSEWHERE].sort();
}

describe('admin API routes', () => {
  const routes = adminRoutes();

  it('finds the routes', () => {
    expect(routes.length).toBeGreaterThan(20);
    for (const route of NOT_ADMIN_ONLY) expect(routes).toContain(route);
  });

  it.each(routes.filter((route) => !NOT_ADMIN_ONLY.has(route)))('%s gates on the shared requireAdmin()', (route) => {
    const source = readFileSync(join(API, route), 'utf8');
    expect(source).toContain("from '@/lib/auth/require-admin'");
    expect(source).toMatch(/await requireAdmin\(\)/);
    expect(source).not.toMatch(/\bisAdmin\(/);
    expect(source).not.toMatch(/function requireAdmin\b/);
  });

  it('keeps the shared helpers free of a private copy', () => {
    expect(readFileSync(join(API, 'admin/connectors/shared.ts'), 'utf8')).not.toMatch(/\bisAdmin\(|function requireAdmin\b/);
  });
});
