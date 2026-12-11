import { describe, expect, it, vi } from 'vitest';
import { assertAppDatabaseConfigured, resolveDbConnectionConfig } from './connection-config';

const discrete = {
  DATABASE_HOST: 'db.internal',
  DATABASE_PORT: '6543',
  DATABASE_USER: 'app',
  DATABASE_PASSWORD: 'secret',
  DATABASE_NAME: 'querynew',
};

function resolve(env: Record<string, string | undefined>, readFile = vi.fn(), warn = vi.fn()) {
  return { config: resolveDbConnectionConfig(env, { readFile, warn }), readFile, warn };
}

describe('assertAppDatabaseConfigured', () => {
  it('fails when neither DATABASE_URL nor DATABASE_HOST is set, or both are blank', () => {
    expect(() => assertAppDatabaseConfigured({})).toThrow(/^No app database configured: set DATABASE_URL, or DATABASE_HOST/);
    expect(() => assertAppDatabaseConfigured({ DATABASE_URL: ' ', DATABASE_HOST: '' })).toThrow('No app database configured');
    expect(() => assertAppDatabaseConfigured({ DATABASE_USER: 'app', DATABASE_NAME: 'querynew' })).toThrow('No app database configured');
  });

  it('passes with DATABASE_URL or DATABASE_HOST', () => {
    expect(() => assertAppDatabaseConfigured({ DATABASE_URL: 'postgres://u:p@h:5432/d' })).not.toThrow();
    expect(() => assertAppDatabaseConfigured(discrete)).not.toThrow();
  });
});

describe('resolveDbConnectionConfig', () => {
  it('uses the discrete DATABASE_* vars when DATABASE_URL is unset', () => {
    expect(resolve(discrete).config).toEqual({
      host: 'db.internal',
      port: 6543,
      user: 'app',
      password: 'secret',
      database: 'querynew',
      ssl: false,
    });
  });

  it('defaults the port to 5432', () => {
    expect(resolve({ ...discrete, DATABASE_PORT: undefined }).config.port).toBe(5432);
  });

  it('prefers DATABASE_URL over the discrete vars', () => {
    const { config } = resolve({ ...discrete, DATABASE_URL: 'postgres://u:p@h:5432/d' });
    expect(config).toEqual({ connectionString: 'postgres://u:p@h:5432/d', ssl: false });
  });

  it('disables TLS unless DATABASE_SSL is exactly "true"', () => {
    expect(resolve({ ...discrete, DATABASE_SSL: 'false' }).config.ssl).toBe(false);
    expect(resolve({ ...discrete, DATABASE_SSL: '1' }).config.ssl).toBe(false);
  });

  it('verifies the server certificate by default', () => {
    const { config, readFile, warn } = resolve({ ...discrete, DATABASE_SSL: 'true' });
    expect(config.ssl).toEqual({ rejectUnauthorized: true });
    expect(readFile).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('loads the CA bundle from DATABASE_SSL_CA', () => {
    const readFile = vi.fn(() => '-----BEGIN CERTIFICATE-----');
    const { config } = resolve(
      { DATABASE_URL: 'postgres://h/d', DATABASE_SSL: 'true', DATABASE_SSL_CA: '/app/certs/ca.pem' },
      readFile,
    );
    expect(readFile).toHaveBeenCalledWith('/app/certs/ca.pem');
    expect(config.ssl).toEqual({ rejectUnauthorized: true, ca: '-----BEGIN CERTIFICATE-----' });
  });

  it('fails loudly when the CA file cannot be read', () => {
    const readFile = vi.fn(() => {
      throw new Error('ENOENT');
    });
    expect(() =>
      resolve({ ...discrete, DATABASE_SSL: 'true', DATABASE_SSL_CA: '/missing.pem' }, readFile),
    ).toThrow('DATABASE_SSL_CA: cannot read /missing.pem: ENOENT');
  });

  it('skips verification only on an explicit opt-out, with a warning', () => {
    const { config, warn } = resolve({
      ...discrete,
      DATABASE_SSL: 'true',
      DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
    });
    expect(config.ssl).toEqual({ rejectUnauthorized: false });
    expect(warn).toHaveBeenCalledOnce();
  });

  it('ignores the opt-out when TLS is off', () => {
    const { config, warn } = resolve({ ...discrete, DATABASE_SSL_REJECT_UNAUTHORIZED: 'false' });
    expect(config.ssl).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });
});
