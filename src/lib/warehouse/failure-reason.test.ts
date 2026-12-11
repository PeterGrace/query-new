import { describe, expect, it } from 'vitest';
import { connectionFailureReason } from './failure-reason';

describe('connectionFailureReason', () => {
  it('says what sign-in and network codes of each engine mean, with the code', () => {
    expect(connectionFailureReason('SQLSTATE 28P01')).toBe('credentials rejected (SQLSTATE 28P01)');
    expect(connectionFailureReason('SQLSTATE 28000')).toBe('credentials rejected (SQLSTATE 28000)');
    expect(connectionFailureReason('SQLSTATE 08004')).toBe('connection rejected (SQLSTATE 08004)');
    expect(connectionFailureReason('SQLSTATE 08006')).toBe('connection failed (SQLSTATE 08006)');
    expect(connectionFailureReason('code ECONNREFUSED')).toBe('connection refused (code ECONNREFUSED)');
    expect(connectionFailureReason('code ENOTFOUND')).toBe('host not found (code ENOTFOUND)');
    expect(connectionFailureReason('code SELF_SIGNED_CERT_IN_CHAIN')).toBe('certificate not trusted (code SELF_SIGNED_CERT_IN_CHAIN)');
    expect(connectionFailureReason('code 390100')).toBe('credentials rejected (code 390100)');
    expect(connectionFailureReason('code 516')).toBe('credentials rejected (code 516)');
    expect(connectionFailureReason('errno 1045')).toBe('credentials rejected (errno 1045)');
    expect(connectionFailureReason('auth invalid_grant')).toBe('credentials rejected (auth invalid_grant)');
    expect(connectionFailureReason('http 401')).toBe('credentials rejected (http 401)');
    expect(connectionFailureReason('http 403')).toBe('access denied (http 403)');
    expect(connectionFailureReason('error_code PERMISSION_DENIED')).toBe('access denied (error_code PERMISSION_DENIED)');
    expect(connectionFailureReason('reason quotaExceeded')).toBe('quota exceeded (reason quotaExceeded)');
  });

  it('gives the code alone where it has no words, and says unknown without one', () => {
    expect(connectionFailureReason('SQLSTATE 57P03')).toBe('SQLSTATE 57P03');
    expect(connectionFailureReason('code 999')).toBe('code 999');
    expect(connectionFailureReason('no code')).toBe('unknown error');
    expect(connectionFailureReason(null)).toBe('unknown error');
  });
});
