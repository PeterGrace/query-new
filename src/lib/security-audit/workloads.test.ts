import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');

it('runs the full-source eval image as nextjs with writable caches and source', () => {
  const stage = read('Dockerfile').split('FROM base AS eval\n')[1].split('FROM base AS runner')[0];
  expect(stage).toContain('RUN addgroup --system --gid 1001 nodejs');
  expect(stage).toContain('RUN adduser --system --uid 1001 nextjs');
  expect(stage).toContain('COPY --chown=nextjs:nodejs . .');
  expect(stage).toContain('chown nextjs:nodejs /app');
  expect(stage).toContain('ENV npm_config_cache=/tmp/.npm');
  expect(stage).toContain('USER nextjs');
  expect(stage.indexOf('USER nextjs')).toBeLessThan(stage.indexOf('CMD ["npm", "run", "eval"]'));
});
