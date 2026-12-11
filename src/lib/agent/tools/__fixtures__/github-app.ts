import { generateKeyPairSync } from 'node:crypto';

/** A GitHub App private key as GitHub issues it (PKCS#1 PEM). */
export const appKeyPem = () =>
  generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
