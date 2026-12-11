import { describe, expect, it } from 'vitest';
import { applyAppFileChanges, normalizeAppPath, MAX_APP_FILE_BYTES } from './files';

describe('normalizeAppPath', () => {
  it('accepts and normalizes app paths', () => {
    expect(normalizeAppPath('./src/App.tsx')).toEqual({ path: 'src/App.tsx' });
    expect(normalizeAppPath('/src/components/Chart.tsx')).toEqual({ path: 'src/components/Chart.tsx' });
  });

  it.each([
    ['../etc/passwd'],
    ['src/../package.json'],
    ['src//App.tsx'],
    ['package.json'],
    ['vite.config.js'],
    ['src/main.tsx'],
    ['src/qn/bridge.ts'],
    ['node_modules/react/index.js'],
    ['src/run.sh'],
    ['src/a b.tsx'],
    [''],
  ])('rejects %s', (p) => {
    expect('error' in normalizeAppPath(p)).toBe(true);
  });
});

describe('applyAppFileChanges', () => {
  it('writes and deletes', () => {
    const r = applyAppFileChanges({ 'src/Old.tsx': 'x' }, [{ path: 'src/App.tsx', contents: 'a' }], ['src/Old.tsx']);
    expect(r).toEqual({ files: { 'src/App.tsx': 'a' }, written: ['src/App.tsx'], deleted: ['src/Old.tsx'] });
  });

  it('rejects the whole batch if any path is locked', () => {
    const r = applyAppFileChanges({}, [
      { path: 'src/App.tsx', contents: 'a' },
      { path: 'src/qn/ui.tsx', contents: 'evil' },
    ]);
    expect(r).toHaveProperty('error');
  });

  it('enforces the per-file size limit', () => {
    const r = applyAppFileChanges({}, [{ path: 'src/App.tsx', contents: 'x'.repeat(MAX_APP_FILE_BYTES + 1) }]);
    expect(r).toHaveProperty('error');
  });

  it('does not mutate the input map', () => {
    const current = { 'src/App.tsx': 'a' };
    applyAppFileChanges(current, [{ path: 'src/App.tsx', contents: 'b' }]);
    expect(current['src/App.tsx']).toBe('a');
  });
});
