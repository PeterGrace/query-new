import { describe, expect, it } from 'vitest';
import { orgSecretNameError } from '../../org-config/secret-names';
import { CONNECTION_FORMS, connectionSecretName, initialFormValues, shownSecretFields } from '.';

describe('connectionSecretName', () => {
  it.each([
    ['marketing', 'auth.secretRef', { 'auth.mode': 'service-account-json' }, 'DB_MARKETING_KEY'],
    ['app_db', 'auth.secretRef', { 'auth.mode': 'password' }, 'DB_APP_DB_PASSWORD'],
    ['finance', 'auth.secretRef', { 'auth.mode': 'pat' }, 'DB_FINANCE_TOKEN'],
    ['finance', 'auth.secretRef', { 'auth.mode': 'keypair' }, 'DB_FINANCE_PRIVATE_KEY'],
    ['finance', 'auth.privateKeyPassphraseRef', { 'auth.mode': 'keypair' }, 'DB_FINANCE_PRIVATE_KEY_PASSPHRASE'],
    ['lake', 'auth.secretRef', { 'auth.mode': 'oauth-m2m' }, 'DB_LAKE_OAUTH_SECRET'],
    ['ducks', 'auth.secretRef', { 'auth.mode': 'token' }, 'DB_DUCKS_TOKEN'],
    ['app_db', 'ssl.caRef', { 'auth.mode': 'password' }, 'DB_APP_DB_CA'],
    ['events', 'tls.caRef', {}, 'DB_EVENTS_CA'],
  ])('%s %s (%o) → %s', (id, key, values, name) => {
    expect(connectionSecretName(id, key, values)).toBe(name);
    expect(orgSecretNameError(name)).toBeNull();
  });

  it('is a valid org secret name for every secret field of every engine, at the longest id', () => {
    const id = `a${'b'.repeat(39)}`;
    for (const form of Object.values(CONNECTION_FORMS)) {
      for (const field of form.fields.filter((f) => f.kind === 'secret')) {
        for (const mode of form.fields.find((f) => f.key === 'auth.mode')?.options ?? [{ value: undefined }]) {
          expect(orgSecretNameError(connectionSecretName(id, field.key, { 'auth.mode': mode.value })), `${form.type} ${field.key}`).toBeNull();
        }
      }
    }
  });
});

describe('shownSecretFields', () => {
  it('follows the form conditions: a CA only with verify-full, a passphrase only with a key pair', () => {
    const pg = CONNECTION_FORMS.postgres;
    expect(shownSecretFields(pg, initialFormValues(pg)).map((f) => f.key)).toEqual(['ssl.caRef', 'auth.secretRef']);
    expect(shownSecretFields(pg, { ...initialFormValues(pg), 'ssl.mode': 'require' }).map((f) => f.key)).toEqual(['auth.secretRef']);
    const sf = CONNECTION_FORMS.snowflake;
    expect(shownSecretFields(sf, { 'auth.mode': 'pat' }).map((f) => f.key)).toEqual(['auth.secretRef']);
    expect(shownSecretFields(sf, { 'auth.mode': 'keypair' }).map((f) => f.key)).toEqual(['auth.secretRef', 'auth.privateKeyPassphraseRef']);
  });
});
