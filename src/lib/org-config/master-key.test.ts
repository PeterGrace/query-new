import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LocalMasterKeyProvider, masterKeyProvider } from './master-key';
import { OrgSecretsKeyError } from './secret-crypto';

const AAD = Buffer.from('org-data-key\0org\0id');

describe('local master key', () => {
  it('rejects weak active keys at both entry points, without exposing the key', () => {
    for (const material of ['', 'weak-key-do-not-log', 'a'.repeat(31)]) {
      expect(() => new LocalMasterKeyProvider(material)).toThrow(OrgSecretsKeyError);
      expect(() => masterKeyProvider({ ENCRYPTION_SECRET: material })).toThrow(OrgSecretsKeyError);
    }
    expect(() => new LocalMasterKeyProvider('weak-key-do-not-log')).toThrow(/at least 32 characters/);
    expect(() => new LocalMasterKeyProvider('weak-key-do-not-log')).not.toThrow(/weak-key-do-not-log/);
    expect(new LocalMasterKeyProvider('a'.repeat(32)).currentKeyId).toMatch(/^local:/);
  });

  it('wraps and unwraps a data key, never storing it in the clear', async () => {
    const provider = new LocalMasterKeyProvider('secret-one----------------------');
    const dataKey = randomBytes(32);
    const { wrapped, masterKeyId } = await provider.wrap(dataKey, AAD);
    expect(masterKeyId).toBe(provider.currentKeyId);
    expect(masterKeyId).toMatch(/^local:[0-9a-f]{16}$/);
    expect(wrapped.includes(dataKey)).toBe(false);
    expect((await provider.unwrap(wrapped, masterKeyId, AAD)).equals(dataKey)).toBe(true);
  });

  it('names each secret with a stable id of its own', () => {
    expect(new LocalMasterKeyProvider('secret-one----------------------').currentKeyId).toBe(new LocalMasterKeyProvider('secret-one----------------------').currentKeyId);
    expect(new LocalMasterKeyProvider('secret-one----------------------').currentKeyId).not.toBe(new LocalMasterKeyProvider('secret-two----------------------').currentKeyId);
  });

  it('binds the wrapped key to its associated data', async () => {
    const provider = new LocalMasterKeyProvider('secret-one----------------------');
    const { wrapped, masterKeyId } = await provider.wrap(randomBytes(32), AAD);
    await expect(provider.unwrap(wrapped, masterKeyId, Buffer.from('org-data-key\0other-org\0id'))).rejects.toThrow(/tampered/);
    const flipped = Buffer.from(wrapped);
    flipped[flipped.length - 1] ^= 0x01;
    await expect(provider.unwrap(flipped, masterKeyId, AAD)).rejects.toThrow(/tampered/);
    await expect(provider.unwrap(wrapped.subarray(1), masterKeyId, AAD)).rejects.toThrow(/malformed/);
  });

  it('rotation: the secondary unwraps what the old master wrapped, and only the current one wraps', async () => {
    const before = new LocalMasterKeyProvider('old-secret----------------------');
    const dataKey = randomBytes(32);
    const old = await before.wrap(dataKey, AAD);
    const rotated = new LocalMasterKeyProvider('new-secret----------------------', 'old-secret----------------------');
    expect((await rotated.unwrap(old.wrapped, old.masterKeyId, AAD)).equals(dataKey)).toBe(true);
    const rewrapped = await rotated.wrap(dataKey, AAD);
    expect(rewrapped.masterKeyId).toBe(new LocalMasterKeyProvider('new-secret----------------------').currentKeyId);
    // Without the secondary, the old master's keys are refused by id, not tried.
    await expect(new LocalMasterKeyProvider('new-secret----------------------').unwrap(old.wrapped, old.masterKeyId, AAD)).rejects.toThrow(OrgSecretsKeyError);
  });

  it('unwraps a pre-upgrade key with a weak secondary, never using it to wrap', async () => {
    // Fixed envelope from legacy-weak-key before the active-key minimum.
    const wrapped = Buffer.from('010101010101010101010101cb24f3740c18f33660d19c6b81b26ec20d8011c04d338bbde5582a4444f175ed5e7bfcad5e73fe2b67e3179d4c680130', 'hex');
    const provider = new LocalMasterKeyProvider('n'.repeat(32), 'legacy-weak-key');
    const key = await provider.unwrap(wrapped, 'local:abf4eaab75bc2027', AAD);
    expect(key.equals(Buffer.alloc(32, 7))).toBe(true);
    const fresh = await provider.wrap(key, AAD);
    expect(fresh.masterKeyId).toBe(provider.currentKeyId);
    expect((await new LocalMasterKeyProvider('n'.repeat(32)).unwrap(fresh.wrapped, fresh.masterKeyId, AAD)).equals(key)).toBe(true);
  });

  it('needs ENCRYPTION_SECRET', () => {
    expect(() => masterKeyProvider({})).toThrow(OrgSecretsKeyError);
    expect(masterKeyProvider({ ENCRYPTION_SECRET: 'a'.repeat(32), ENCRYPTION_SECRET_SECONDARY: 'b' }).currentKeyId).toBe(new LocalMasterKeyProvider('a'.repeat(32)).currentKeyId);
  });
});
