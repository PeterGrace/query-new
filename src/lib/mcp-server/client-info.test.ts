import { describe, expect, it } from 'vitest';
import { clientIpFrom } from './client-info';

const headers = (h: Record<string, string>) => (k: string) => h[k.toLowerCase()] ?? null;

describe('clientIpFrom', () => {
  it('prefers x-real-ip, which nginx overwrites and a caller cannot forge', () => {
    expect(
      clientIpFrom(headers({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '1.2.3.4' })),
    ).toBe('203.0.113.7');
  });

  // The whole point: nginx appends the peer, so a caller who sends their own
  // X-Forwarded-For only prepends noise. Reading the left end would log the
  // attacker's chosen value and be believed during an incident.
  it('takes the entry nginx appended, not the one the caller sent', () => {
    expect(clientIpFrom(headers({ 'x-forwarded-for': '1.2.3.4, 203.0.113.7' }))).toBe('203.0.113.7');
  });

  it('handles a single-entry chain', () => {
    expect(clientIpFrom(headers({ 'x-forwarded-for': '203.0.113.7' }))).toBe('203.0.113.7');
  });

  it('tolerates whitespace and empty entries', () => {
    expect(clientIpFrom(headers({ 'x-forwarded-for': ' 1.2.3.4 , , 203.0.113.7 ' }))).toBe(
      '203.0.113.7',
    );
  });

  it('returns null when the edge sent nothing', () => {
    expect(clientIpFrom(headers({}))).toBeNull();
  });

  // A forged chain shorter than the configured hop count must not fall off the
  // left end into an attacker-supplied value.
  it('clamps to the first entry rather than indexing past it', () => {
    expect(clientIpFrom(headers({ 'x-forwarded-for': '203.0.113.7' }))).toBe('203.0.113.7');
  });
});
