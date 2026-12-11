import { describe, expect, it } from 'vitest';
import { EVALS_YAML_DOCS_URL } from '@/lib/evals/example';
import { CUSTOMER_DOCS, customerDocHref, docLinkTarget, readCustomerDoc, type CustomerDocSlug } from './customer-docs';

describe('readCustomerDoc', () => {
  it('reads every served doc from docs/', async () => {
    for (const slug of Object.keys(CUSTOMER_DOCS) as CustomerDocSlug[]) {
      expect(await readCustomerDoc(slug)).toMatch(/^(<!--.*-->\s*)?# /);
    }
  });

  it('serves nothing outside the allowlist: unknown docs, file names, paths and prototype keys', async () => {
    for (const slug of ['security', 'SECURITY.md', 'EVALS_YAML.md', '../package.json', '..%2Fpackage.json', '../../docs/EVALS_YAML.md', '', '__proto__', 'constructor', 'toString']) {
      expect(await readCustomerDoc(slug)).toBeNull();
    }
  });
});

describe('docLinkTarget', () => {
  it('sends a link to a served doc to its page, anchor kept', () => {
    expect(docLinkTarget('EVALS_YAML.md')).toEqual({ href: '/settings/admin/docs/evals-yaml', external: false });
    expect(docLinkTarget('./ORG_CONFIG.md#evalsyaml')).toEqual({ href: '/settings/admin/docs/org-config#evalsyaml', external: false });
    expect(docLinkTarget('BIGQUERY_SETUP.md')).toEqual({ href: '/settings/admin/docs/bigquery-setup', external: false });
    expect(docLinkTarget('../EVALS_YAML.md')).toEqual({ href: '/settings/admin/docs/evals-yaml', external: false });
  });

  it('shows a link to anything else in the repo as text', () => {
    for (const href of ['EVALS.md', 'SECURITY.md#keys', '../README.md', 'docs/EVALS_YAML.md', 'images/flow.png', 'javascript:alert(1)', '', undefined]) {
      expect(docLinkTarget(href)).toBeNull();
    }
  });

  it('keeps absolute links and in-page anchors', () => {
    expect(docLinkTarget('https://docs.snowflake.com/en/user-guide')).toEqual({ href: 'https://docs.snowflake.com/en/user-guide', external: true });
    expect(docLinkTarget('#fields')).toEqual({ href: '#fields', external: false });
  });
});

it("points the evals.yaml empty state's docs link at the served page", () => {
  expect(EVALS_YAML_DOCS_URL).toBe(customerDocHref('evals-yaml'));
});
