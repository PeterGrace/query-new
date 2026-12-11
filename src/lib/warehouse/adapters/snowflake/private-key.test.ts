import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PrivateKeyError, toSnowflakePrivateKey } from './private-key';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PKCS8 = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const PKCS1 = privateKey.export({ format: 'pem', type: 'pkcs1' }).toString();
const ENCRYPTED = privateKey.export({ format: 'pem', type: 'pkcs8', cipher: 'aes-256-cbc', passphrase: 'open sesame' }).toString();
const ENCRYPTED_PKCS1 = privateKey.export({ format: 'pem', type: 'pkcs1', cipher: 'aes-256-cbc', passphrase: 'open sesame' }).toString();
const BODY = PKCS8.split('\n')[1];

function reason(pem: string, passphrase?: string): string {
  try {
    toSnowflakePrivateKey(pem, passphrase);
  } catch (error) {
    expect(error).toBeInstanceOf(PrivateKeyError);
    const { message } = error as Error;
    // Never echoes key material.
    expect(message).not.toContain(BODY);
    expect(message).not.toContain('open sesame');
    return message;
  }
  throw new Error('expected a PrivateKeyError');
}

/** The unencrypted PKCS#8 form snowflake-sdk accepts inline (its util.isPrivateKey). */
function sdkAccepts(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.startsWith('-----BEGIN PRIVATE KEY-----') && trimmed.endsWith('\n-----END PRIVATE KEY-----');
}

describe('toSnowflakePrivateKey', () => {
  it('returns an unencrypted PKCS#8 key unchanged', () => {
    expect(toSnowflakePrivateKey(PKCS8)).toBe(PKCS8);
  });

  it.each([
    ['PKCS#1', PKCS1, undefined],
    ['encrypted PKCS#8', ENCRYPTED, 'open sesame'],
    ['encrypted PKCS#1', ENCRYPTED_PKCS1, 'open sesame'],
    ['CRLF line endings', PKCS8.replace(/\n/g, '\r\n'), undefined],
    ['surrounding whitespace', `\n  ${PKCS8}\n\n`, undefined],
  ])('converts %s to the same unencrypted PKCS#8 key', (_name, pem, passphrase) => {
    const key = toSnowflakePrivateKey(pem, passphrase);
    expect(sdkAccepts(key)).toBe(true);
    expect(key).toBe(PKCS8);
  });

  it('tolerates a passphrase for a key that is not encrypted', () => {
    expect(toSnowflakePrivateKey(PKCS8, 'unused')).toBe(PKCS8);
  });

  it('asks for the passphrase of an encrypted key', () => {
    expect(reason(ENCRYPTED)).toBe('is encrypted; set warehouse.auth.privateKeyPassphraseRef');
    expect(reason(ENCRYPTED_PKCS1)).toBe('is encrypted; set warehouse.auth.privateKeyPassphraseRef');
  });

  it('says when the passphrase is wrong, however the decrypt fails', () => {
    // A wrong passphrase usually fails as ERR_OSSL_BAD_DECRYPT, but about 1 in 256
    // decrypts to garbage with valid CBC padding and then fails to parse. Find a
    // wrong passphrase of each kind with node:crypto, then check both get the
    // same message: deterministic coverage, and cheaper than trying 1000.
    const byKind = new Map<string, string>();
    for (let i = 0; i < 5000 && byKind.size < 2; i++) {
      const passphrase = `wrong-${i}`;
      try {
        createPrivateKey({ key: ENCRYPTED, format: 'pem', passphrase });
      } catch (error) {
        const kind = (error as { code?: string }).code === 'ERR_OSSL_BAD_DECRYPT' ? 'bad-decrypt' : 'parse';
        if (!byKind.has(kind)) byKind.set(kind, passphrase);
      }
    }
    expect([...byKind.keys()].sort()).toEqual(['bad-decrypt', 'parse']);
    for (const passphrase of byKind.values()) {
      expect(reason(ENCRYPTED, passphrase)).toBe('could not be decrypted: wrong passphrase, or the key is damaged');
    }
    expect(reason(ENCRYPTED_PKCS1, 'nope')).toBe('could not be decrypted: wrong passphrase, or the key is damaged');
  }, 30_000);

  it('rejects a paste that lost its line breaks', () => {
    expect(reason(PKCS8.replace(/\n/g, ' '))).toBe('has no line breaks; store the PEM with its line breaks');
  });

  it('rejects text that is not a PEM private key, and a public key', () => {
    expect(reason('hunter2')).toBe('is not a PEM private key (expected "-----BEGIN PRIVATE KEY-----")');
    expect(reason(publicKey.export({ format: 'pem', type: 'spki' }).toString())).toMatch(/^is a public key;/);
  });

  it('rejects a damaged key without echoing it', () => {
    const lines = PKCS8.trim().split('\n');
    const truncated = [...lines.slice(0, 3), lines.at(-1)].join('\n');
    expect(reason(truncated)).toBe('could not be read: the PEM is damaged or incomplete');
  });

  it('rejects a non-RSA key', () => {
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    expect(reason(ec)).toBe('is an EC key; Snowflake key-pair auth needs RSA');
  });
});
