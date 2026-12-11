import { describe, expect, it } from 'vitest';
import {
  isReservedOrgSecretName,
  ORG_SECRET_MAX_BYTES,
  orgSecretNameError,
  orgSecretNameWarning,
  orgSecretRef,
  orgSecretValueError,
  referencedOrgSecretNames,
} from './secret-names';
import { SECRET_REF_PATTERN } from './schema';

describe('org secret rules', () => {
  it.each(['SF_TOKEN', 'a.b-c_1', 'x'])('accepts the name %s', (name) => {
    expect(orgSecretNameError(name)).toBeNull();
    // A valid name always makes a valid config reference.
    expect(SECRET_REF_PATTERN.test(orgSecretRef(name))).toBe(true);
  });

  it.each(['', 'has space', 'a/b', 'é', 'secret:X'])('rejects the name %j', (name) => {
    expect(orgSecretNameError(name)).toBe('Invalid secret name: use letters, digits, "_", "." or "-", starting with a letter, digit or "_"');
    // ...and the config schema rejects it as a reference too.
    expect(SECRET_REF_PATTERN.test(orgSecretRef(name))).toBe(false);
  });

  // Refused at write time (they break the URL path), but a config stored before
  // the rule must still load, so the reference pattern keeps accepting them.
  it.each(['.', '..', '.hidden', '-x'])('refuses to save %j but still accepts it in a reference', (name) => {
    expect(orgSecretNameError(name)).toBe('Invalid secret name: use letters, digits, "_", "." or "-", starting with a letter, digit or "_"');
    expect(SECRET_REF_PATTERN.test(orgSecretRef(name))).toBe(true);
    expect(SECRET_REF_PATTERN.test(`env:${name}`)).toBe(true);
  });

  it('keeps the reference pattern stored configs were validated against', () => {
    expect(SECRET_REF_PATTERN.source).toBe('^(env|secret):[A-Za-z0-9_.-]+$');
  });

  it('does not echo a rejected name, which may be a pasted secret', () => {
    const pasted = 'sk-live abc/DEF+123==';
    expect(orgSecretNameError(pasted)).not.toContain('sk-live');
  });

  // A known key prefix is refused: a name is stored in plain text and sent in the URL.
  it.each(['sk-proj-abc123', 'sk_live_abc', 'pk_live_abc', 'pk_test_abc', 'ghp_abcdef', 'github_pat_11ABC', 'glpat-abc', 'xoxb-123', 'AKIAIOSFODNN7EXAMPLE'])(
    'refuses %s as a name, without echoing it',
    (name) => {
      expect(orgSecretNameError(name)).toMatch(/looks like a key, not a name/);
      expect(orgSecretNameError(name)).not.toContain(name);
    },
  );

  it.each(['pk_snowflake', 'pk-signing', 'PK_ROTATION'])('accepts %s, a private-key name, not a Stripe key', (name) => {
    expect(orgSecretNameError(name)).toBeNull();
  });

  it.each(['BOLT_MCP_OAUTH.org-1', 'bolt_mcp_oauth.org-1', 'BOLT_MCP_OAUTH.'])('refuses %s, a name the app keeps for a connection it manages', (name) => {
    expect(isReservedOrgSecretName(name)).toBe(true);
    expect(orgSecretNameError(name)).toMatch(/reserved/);
  });

  it('reserves only the prefix', () => {
    expect(orgSecretNameError('BOLT_MCP_OAUTH')).toBeNull();
    expect(orgSecretNameError('MY_BOLT_MCP_OAUTH.x')).toBeNull();
  });

  it('only warns about a name that merely looks generated', () => {
    const name = 'a3f9c2e1b7d84f6a9e0c5b2d';
    expect(orgSecretNameError(name)).toBeNull();
    expect(orgSecretNameWarning(name)).toMatch(/looks like a key/);
    expect(orgSecretNameWarning(name)).not.toContain(name);
  });

  it.each(['SF_TOKEN', 'OPENAI_API_KEY', 'SNOWFLAKE_PRIVATE_KEY_PASSPHRASE', 'skip-list', 'warehouse.password', 'x'])(
    'does not warn about %s',
    (name) => {
      expect(orgSecretNameWarning(name)).toBeNull();
    },
  );

  it('rejects empty and oversized values by UTF-8 bytes, without echoing them', () => {
    expect(orgSecretValueError('')).toMatch(/must not be empty/);
    expect(orgSecretValueError('x'.repeat(ORG_SECRET_MAX_BYTES))).toBeNull();
    // Under the limit in characters, over it in bytes.
    const multibyte = 'é'.repeat(ORG_SECRET_MAX_BYTES / 2 + 1);
    const error = orgSecretValueError(multibyte);
    expect(error).toMatch(/exceeds 65536 bytes/);
    expect(error).not.toContain('é');
  });

  it('finds secret: references anywhere in a config, names only', () => {
    const config = {
      org: { name: 'Acme', note: 'not a secret:ref because of the spaces' },
      auth: { providers: [{ type: 'oidc', clientSecretRef: 'secret:OIDC' }, { clientSecretRef: 'env:GOOGLE' }] },
      warehouse: { secretRef: 'secret:SF_TOKEN' },
      llm: { apiKeyRef: 'secret:SF_TOKEN' },
      count: 3,
      off: null,
    };
    expect(referencedOrgSecretNames(config)).toEqual(['OIDC', 'SF_TOKEN']);
    expect(referencedOrgSecretNames({})).toEqual([]);
    // A name from before the write-time rules still counts, so deleting it warns.
    expect(referencedOrgSecretNames({ llm: { apiKeyRef: 'secret:.legacy' } })).toEqual(['.legacy']);
  });
});
