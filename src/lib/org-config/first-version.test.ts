import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COMPANY_SETTINGS_PATH, DATABASES_SETTINGS_PATH } from './first-version';

const APP_DIR = fileURLToPath(new URL('../../app', import.meta.url));

describe('setup step paths', () => {
  it.each([COMPANY_SETTINGS_PATH, DATABASES_SETTINGS_PATH])('%s is a page of the app', (href) => {
    expect(existsSync(path.join(APP_DIR, href, 'page.tsx'))).toBe(true);
  });
});
