import { describe, expect, it } from 'vitest';
import { redactEmail } from './redact-email';

describe('redactEmail', () => {
  it('keeps the first character and the domain', () => {
    expect(redactEmail('jane.doe@acme.com')).toBe('j***@acme.com');
    expect(redactEmail('J@Acme.COM')).toBe('J***@acme.com');
  });

  it('keeps only the last domain of an address with more than one @', () => {
    expect(redactEmail('"a@b"@acme.com')).toBe('"***@acme.com');
  });

  it('shows nothing of a value that is not an address', () => {
    expect(redactEmail('jane')).toBe('[redacted]');
    expect(redactEmail('@acme.com')).toBe('[redacted]');
  });

  it('says when there is no address', () => {
    expect(redactEmail('')).toBe('(no email)');
    expect(redactEmail(null)).toBe('(no email)');
    expect(redactEmail(undefined)).toBe('(no email)');
  });
});
