import { createPrivateKey, type KeyObject } from 'node:crypto';

/**
 * A private key that can't be used for Snowflake key-pair auth. The message is
 * a fragment ("is encrypted; ...") for the caller to prefix with where the key
 * came from, and never contains key material.
 */
export class PrivateKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrivateKeyError';
  }
}

const PRIVATE_KEY_HEADER = /-----BEGIN (RSA |ENCRYPTED )?PRIVATE KEY-----/;

/**
 * The PEM private key `pem` as snowflake-sdk takes it inline: unencrypted
 * PKCS#8. The SDK ignores privateKeyPass for an inline key and only accepts
 * "BEGIN PRIVATE KEY", so an encrypted (or PKCS#1) key is decrypted and
 * re-encoded here. Snowflake signs the login JWT with RS256, so the key must be RSA.
 */
export function toSnowflakePrivateKey(pem: string, passphrase?: string): string {
  const text = pem.trim();
  if (!PRIVATE_KEY_HEADER.test(text)) {
    if (/-----BEGIN [A-Z ]*PUBLIC KEY-----/.test(text)) {
      throw new PrivateKeyError('is a public key; reference the private key (Snowflake holds the public one)');
    }
    throw new PrivateKeyError('is not a PEM private key (expected "-----BEGIN PRIVATE KEY-----")');
  }
  if (!/[\r\n]/.test(text)) {
    throw new PrivateKeyError('has no line breaks; store the PEM with its line breaks');
  }
  const encrypted = text.includes('-----BEGIN ENCRYPTED PRIVATE KEY-----') || text.includes('Proc-Type: 4,ENCRYPTED');
  if (encrypted && !passphrase) {
    throw new PrivateKeyError('is encrypted; set warehouse.auth.privateKeyPassphraseRef');
  }

  let key: KeyObject;
  try {
    key = createPrivateKey({ key: text, format: 'pem', passphrase });
  } catch {
    // A wrong passphrase usually fails as ERR_OSSL_BAD_DECRYPT, but about 1 in
    // 256 decrypts to garbage with valid CBC padding and then fails to parse.
    // Without the right passphrase the two can't be told apart.
    if (encrypted) throw new PrivateKeyError('could not be decrypted: wrong passphrase, or the key is damaged');
    throw new PrivateKeyError('could not be read: the PEM is damaged or incomplete');
  }
  if (key.asymmetricKeyType !== 'rsa') {
    throw new PrivateKeyError(`is an ${key.asymmetricKeyType?.toUpperCase() ?? 'unknown'} key; Snowflake key-pair auth needs RSA`);
  }
  return key.export({ format: 'pem', type: 'pkcs8' }).toString();
}
