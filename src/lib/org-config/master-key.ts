import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { assertEncryptionSecret, OrgSecretsKeyError } from './secret-crypto';

// The master key that wraps each org's data key (org-data-keys.ts). Behind an
// interface so a cloud KMS can replace the local key later: wrap and unwrap
// are async for that reason, and every wrapped key records the id of the
// master key that wrapped it, so keys wrapped by an old master stay readable
// while they are rewrapped.
//
// Local mode, the only one today: the master key is derived with HKDF-SHA256
// from ENCRYPTION_SECRET (a different derivation from the v1 secrets key, so
// the two never coincide). ENCRYPTION_SECRET_SECONDARY, when set, is a second
// master accepted for unwrapping only, never for wrapping: the overlap that
// lets ENCRYPTION_SECRET be rotated without downtime (docs/SECURITY.md).

export interface MasterKeyProvider {
  /** The master key new data keys are wrapped with. */
  readonly currentKeyId: string;
  wrap(dataKey: Buffer, aad: Buffer): Promise<{ wrapped: Buffer; masterKeyId: string }>;
  /** Throws when masterKeyId is not one this provider holds, or the data was tampered with. */
  unwrap(wrapped: Buffer, masterKeyId: string, aad: Buffer): Promise<Buffer>;
}

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const DATA_KEY_BYTES = 32;
const HKDF_SALT = 'query-new/org-data-keys';

interface LocalKey {
  id: string;
  key: Buffer;
}

function localKey(material: string): LocalKey {
  const key = Buffer.from(hkdfSync('sha256', material, HKDF_SALT, 'master/aes-256-gcm/v1', 32));
  // A separate derivation, not a hash of the key: the id is stored in the clear.
  const id = Buffer.from(hkdfSync('sha256', material, HKDF_SALT, 'master/key-id/v1', 8)).toString('hex');
  return { id: `local:${id}`, key };
}

export class LocalMasterKeyProvider implements MasterKeyProvider {
  private readonly keys: LocalKey[];

  constructor(current: string, secondary?: string) {
    assertEncryptionSecret(current);
    this.keys = [localKey(current)];
    if (secondary && secondary !== current) this.keys.push(localKey(secondary));
  }

  get currentKeyId(): string {
    return this.keys[0].id;
  }

  async wrap(dataKey: Buffer, aad: Buffer): Promise<{ wrapped: Buffer; masterKeyId: string }> {
    const { id, key } = this.keys[0];
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_BYTES });
    cipher.setAAD(aad);
    const encrypted = Buffer.concat([cipher.update(dataKey), cipher.final()]);
    return { wrapped: Buffer.concat([iv, cipher.getAuthTag(), encrypted]), masterKeyId: id };
  }

  async unwrap(wrapped: Buffer, masterKeyId: string, aad: Buffer): Promise<Buffer> {
    const master = this.keys.find((k) => k.id === masterKeyId);
    if (!master) throw new OrgSecretsKeyError(`Org data key is wrapped by master key ${masterKeyId}, which is not configured`);
    if (wrapped.length !== IV_BYTES + AUTH_TAG_BYTES + DATA_KEY_BYTES) throw new Error('Org data key failed to unwrap: malformed');
    const decipher = createDecipheriv(ALGORITHM, master.key, wrapped.subarray(0, IV_BYTES), { authTagLength: AUTH_TAG_BYTES });
    decipher.setAAD(aad);
    decipher.setAuthTag(wrapped.subarray(IV_BYTES, IV_BYTES + AUTH_TAG_BYTES));
    try {
      return Buffer.concat([decipher.update(wrapped.subarray(IV_BYTES + AUTH_TAG_BYTES)), decipher.final()]);
    } catch {
      throw new Error('Org data key failed to unwrap: wrong master key or tampered data');
    }
  }
}

/** The configured provider. Read from the env on each call, so a test's stubbed env applies. */
export function masterKeyProvider(env: Record<string, string | undefined> = process.env): MasterKeyProvider {
  const current = env.ENCRYPTION_SECRET;
  if (!current) throw new OrgSecretsKeyError();
  return new LocalMasterKeyProvider(current, env.ENCRYPTION_SECRET_SECONDARY || undefined);
}
