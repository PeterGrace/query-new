import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DENIED_ENV_SECRET_REFS } from './schema';

/**
 * docs/SECURITY.md tells operators what an admin can and can't reach. A name
 * added to the denylist, or a host an admin picks, that the doc doesn't
 * mention leaves them misjudging the admin role.
 */

const doc = readFileSync(path.join(process.cwd(), 'docs/SECURITY.md'), 'utf8');

describe('docs/SECURITY.md', () => {
  it.each([...DENIED_ENV_SECRET_REFS.names, ...DENIED_ENV_SECRET_REFS.prefixes.map((p) => `${p}*`)])('names the denied env ref %s', (name) => {
    expect(doc).toContain(`\`${name}\``);
  });

  it('names the SMTP host as a destination an admin picks', () => {
    expect(doc).toContain('`email.smtp.host`');
  });
});
