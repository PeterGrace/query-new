import { describe, expect, it } from 'vitest';
import { collectTemplate, renderTemplateModule } from '../../../scripts/build-webcontainer-template.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_APP_FILES, TEMPLATE_FILES } from './template.generated';
import { toFileSystemTree } from './runtime';
import { isLockedAppPath } from '@/lib/workflow-app/files';

describe('webcontainer template', () => {
  it('template.generated.ts matches webcontainer-template/ (run scripts/build-webcontainer-template.mjs)', () => {
    const generated = readFileSync(fileURLToPath(new URL('./template.generated.ts', import.meta.url)), 'utf8');
    expect(generated).toBe(renderTemplateModule(collectTemplate()));
  });

  it('locks every scaffold file and leaves starters editable', () => {
    for (const p of Object.keys(TEMPLATE_FILES)) {
      if (p === 'package-lock.json' || p === 'index.html' || p.startsWith('src/')) expect(isLockedAppPath(p)).toBe(true);
    }
    for (const p of Object.keys(DEFAULT_APP_FILES)) expect(isLockedAppPath(p)).toBe(false);
    expect(Object.keys(DEFAULT_APP_FILES).sort()).toEqual(['src/App.tsx', 'src/index.css']);
  });

  it('builds a nested file tree', () => {
    expect(toFileSystemTree({ 'a.txt': '1', 'src/b/c.ts': '2', 'src/d.ts': '3' })).toEqual({
      'a.txt': { file: { contents: '1' } },
      src: { directory: { b: { directory: { 'c.ts': { file: { contents: '2' } } } }, 'd.ts': { file: { contents: '3' } } } },
    });
  });
});
