import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DATA_KEY_VERSION,
  dataKeyIdOf,
  decryptSecret,
  decryptSecretWithDataKey,
  encryptSecret,
  encryptSecretWithDataKey,
  KEY_VERSION,
  OrgSecretsKeyError,
  orgSecretsAvailable,
  type DataKey,
} from './secret-crypto';

beforeEach(() => {
  vi.stubEnv('ENCRYPTION_SECRET', 'test-encryption-secret----------');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('org secret encryption', () => {
  it('rejects a weak active key with a safe, actionable usage error', () => {
    const enc = encryptSecret('A', 'value');
    vi.stubEnv('ENCRYPTION_SECRET', 'weak-key-do-not-log');
    for (const use of [() => encryptSecret('A', 'value'), () => decryptSecret('A', enc), orgSecretsAvailable]) {
      expect(use).toThrow(OrgSecretsKeyError);
      expect(use).toThrow(/ENCRYPTION_SECRET must be at least 32 characters/);
      expect(use).toThrow(/ENCRYPTION_SECRET_SECONDARY/);
      expect(use).not.toThrow(/weak-key-do-not-log/);
    }
  });

  it('accepts the minimum and documented hex generation format without changing derivation', () => {
    for (const material of ['a'.repeat(32), randomBytes(32).toString('hex')]) {
      vi.stubEnv('ENCRYPTION_SECRET', material);
      expect(orgSecretsAvailable()).toBe(true);
      expect(decryptSecret('A', encryptSecret('A', 'value'))).toBe('value');
    }
    vi.stubEnv('ENCRYPTION_SECRET', 'a'.repeat(31));
    expect(() => encryptSecret('A', 'value')).toThrow(OrgSecretsKeyError);
    vi.stubEnv('ENCRYPTION_SECRET', '');
    expect(orgSecretsAvailable()).toBe(false);
  });

  it('round-trips a value and never stores it in the clear', () => {
    const enc = encryptSecret('SNOWFLAKE_TOKEN', 'super-secret-value');
    expect(enc.keyVersion).toBe(KEY_VERSION);
    expect(enc.iv).toHaveLength(12);
    expect(enc.authTag).toHaveLength(16);
    expect(enc.ciphertext.toString('utf8')).not.toContain('super-secret-value');
    expect(decryptSecret('SNOWFLAKE_TOKEN', enc)).toBe('super-secret-value');
  });

  it('uses a fresh IV per encryption', () => {
    const a = encryptSecret('A', 'same');
    const b = encryptSecret('A', 'same');
    expect(a.iv.equals(b.iv)).toBe(false);
    expect(a.ciphertext.equals(b.ciphertext)).toBe(false);
  });

  it('detects a tampered ciphertext', () => {
    const enc = encryptSecret('A', 'value');
    const ciphertext = Buffer.from(enc.ciphertext);
    ciphertext[0] ^= 0x01;
    expect(() => decryptSecret('A', { ...enc, ciphertext })).toThrow(/tampered/);
  });

  it('detects a tampered auth tag', () => {
    const enc = encryptSecret('A', 'value');
    const authTag = Buffer.from(enc.authTag);
    authTag[0] ^= 0x01;
    expect(() => decryptSecret('A', { ...enc, authTag })).toThrow(/tampered/);
  });

  it('binds the ciphertext to its name', () => {
    const enc = encryptSecret('A', 'value');
    expect(() => decryptSecret('B', enc)).toThrow(/tampered/);
  });

  it('fails to decrypt under a different key', () => {
    const enc = encryptSecret('A', 'value');
    vi.stubEnv('ENCRYPTION_SECRET', 'another-secret------------------');
    expect(() => decryptSecret('A', enc)).toThrow(/wrong key/);
  });

  it('ignores APP_ENCRYPTION_KEY, so setting it later does not switch keys', () => {
    const enc = encryptSecret('A', 'value');
    vi.stubEnv('APP_ENCRYPTION_KEY', 'app-key');
    expect(decryptSecret('A', enc)).toBe('value');
    vi.stubEnv('ENCRYPTION_SECRET', '');
    expect(() => encryptSecret('A', 'value')).toThrow(OrgSecretsKeyError);
  });

  it('fails clearly when no key is configured', () => {
    const enc = encryptSecret('A', 'value');
    vi.stubEnv('ENCRYPTION_SECRET', '');
    expect(() => encryptSecret('A', 'value')).toThrow(OrgSecretsKeyError);
    expect(() => decryptSecret('A', enc)).toThrow(/need ENCRYPTION_SECRET/);
  });

  it('rejects a truncated auth tag', () => {
    const enc = encryptSecret('A', 'value');
    expect(() => decryptSecret('A', { ...enc, authTag: enc.authTag.subarray(0, 4) })).toThrow(/failed to decrypt/);
  });

  it('rejects an unknown key version', () => {
    const enc = encryptSecret('A', 'value');
    expect(() => decryptSecret('A', { ...enc, keyVersion: 99 })).toThrow(/key version 99/);
  });
});

describe('org secret encryption under an org data key (v2)', () => {
  const ORG_A = '11111111-1111-4111-8111-111111111111';
  const ORG_B = '22222222-2222-4222-8222-222222222222';
  const keyA: DataKey = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', key: randomBytes(32) };
  const keyB: DataKey = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', key: randomBytes(32) };

  it('round-trips, prefixed with the version and the data key id', () => {
    const enc = encryptSecretWithDataKey(ORG_A, 'SNOWFLAKE_TOKEN', 'super-secret-value', keyA);
    expect(enc.keyVersion).toBe(DATA_KEY_VERSION);
    expect(enc.ciphertext[0]).toBe(DATA_KEY_VERSION);
    expect(dataKeyIdOf('SNOWFLAKE_TOKEN', enc)).toBe(keyA.id);
    expect(enc.ciphertext.toString('utf8')).not.toContain('super-secret-value');
    expect(decryptSecretWithDataKey(ORG_A, 'SNOWFLAKE_TOKEN', enc, keyA)).toBe('super-secret-value');
  });

  it('needs no ENCRYPTION_SECRET once the data key is unwrapped', () => {
    const enc = encryptSecretWithDataKey(ORG_A, 'A', 'value', keyA);
    vi.stubEnv('ENCRYPTION_SECRET', '');
    expect(decryptSecretWithDataKey(ORG_A, 'A', enc, keyA)).toBe('value');
  });

  it("can't be decrypted with another org's key, nor as another org", () => {
    const enc = encryptSecretWithDataKey(ORG_A, 'A', 'value', keyA);
    expect(() => decryptSecretWithDataKey(ORG_B, 'A', enc, keyB)).toThrow(/another data key/);
    // Even with the key id forged to B's, the bytes don't authenticate under B's key.
    const forged = { ...enc, ciphertext: Buffer.concat([enc.ciphertext.subarray(0, 1), Buffer.from(keyB.id.replace(/-/g, ''), 'hex'), enc.ciphertext.subarray(17)]) };
    expect(() => decryptSecretWithDataKey(ORG_B, 'A', forged, keyB)).toThrow(/tampered/);
    // A's own key, but the row moved to org B: the org is in the associated data.
    expect(() => decryptSecretWithDataKey(ORG_B, 'A', enc, keyA)).toThrow(/tampered/);
  });

  it('binds the ciphertext to its name and detects tampering', () => {
    const enc = encryptSecretWithDataKey(ORG_A, 'A', 'value', keyA);
    expect(() => decryptSecretWithDataKey(ORG_A, 'B', enc, keyA)).toThrow(/tampered/);
    const ciphertext = Buffer.from(enc.ciphertext);
    ciphertext[ciphertext.length - 1] ^= 0x01;
    expect(() => decryptSecretWithDataKey(ORG_A, 'A', { ...enc, ciphertext }, keyA)).toThrow(/tampered/);
    expect(() => decryptSecretWithDataKey(ORG_A, 'A', { ...enc, authTag: enc.authTag.subarray(0, 4) }, keyA)).toThrow(/tampered/);
  });

  it('binds the org id whatever its case', () => {
    const org = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    const enc = encryptSecretWithDataKey(org.toUpperCase(), 'A', 'value', keyA);
    expect(decryptSecretWithDataKey(org, 'A', enc, keyA)).toBe('value');
  });

  it('a v1 secret is not mistaken for v2, and v1 decrypt refuses v2', () => {
    const v1 = encryptSecret('A', 'value');
    expect(() => dataKeyIdOf('A', v1)).toThrow(/not encrypted with an org data key/);
    const v2 = encryptSecretWithDataKey(ORG_A, 'A', 'value', keyA);
    expect(() => decryptSecret('A', v2)).toThrow(/key version 2/);
  });
});

describe('v1 secrets while ENCRYPTION_SECRET is rotated', () => {
  it('reads pre-upgrade ciphertext with a weak secondary, but never encrypts with it', () => {
    // Fixed v1 vector encrypted with legacy-weak-key before the minimum was enforced.
    const legacy = {
      ciphertext: Buffer.from('255664d67644b176454f83dc', 'hex'),
      iv: Buffer.from('010101010101010101010101', 'hex'),
      authTag: Buffer.from('97a301566b38d0275a1bca6fd85301dd', 'hex'),
      keyVersion: KEY_VERSION,
    };
    vi.stubEnv('ENCRYPTION_SECRET_SECONDARY', 'legacy-weak-key');
    expect(decryptSecret('A', legacy)).toBe('legacy-value');
    const fresh = encryptSecret('A', 'fresh');
    vi.stubEnv('ENCRYPTION_SECRET_SECONDARY', '');
    expect(decryptSecret('A', fresh)).toBe('fresh');
  });

  it('decrypt with ENCRYPTION_SECRET_SECONDARY, and are still encrypted with ENCRYPTION_SECRET only', () => {
    const old = encryptSecret('A', 'value');
    vi.stubEnv('ENCRYPTION_SECRET', 'the-new-secret------------------');
    expect(() => decryptSecret('A', old)).toThrow(/wrong key/);
    vi.stubEnv('ENCRYPTION_SECRET_SECONDARY', 'test-encryption-secret----------');
    expect(decryptSecret('A', old)).toBe('value');
    const fresh = encryptSecret('A', 'value');
    vi.stubEnv('ENCRYPTION_SECRET_SECONDARY', '');
    expect(decryptSecret('A', fresh)).toBe('value');
  });
});
