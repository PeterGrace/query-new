import { describe, expect, it } from 'vitest';
import { isValidCodeChallenge, isValidCodeVerifier, s256, verifyPkce } from './pkce';

// RFC 7636 Appendix B.
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

describe('PKCE S256', () => {
  it('matches the RFC 7636 example', () => {
    expect(s256(VERIFIER)).toBe(CHALLENGE);
    expect(verifyPkce(VERIFIER, CHALLENGE)).toBe(true);
  });

  it('refuses another verifier, a missing one, and a malformed one', () => {
    expect(verifyPkce(`${VERIFIER.slice(0, -1)}Q`, CHALLENGE)).toBe(false);
    expect(verifyPkce(null, CHALLENGE)).toBe(false);
    expect(verifyPkce('short', s256('short'))).toBe(false);
    // plain PKCE: the challenge is the verifier.
    expect(verifyPkce(VERIFIER, VERIFIER)).toBe(false);
  });

  it('checks the shapes RFC 7636 allows', () => {
    expect(isValidCodeChallenge(CHALLENGE)).toBe(true);
    expect(isValidCodeChallenge(`${CHALLENGE}=`)).toBe(false);
    expect(isValidCodeChallenge(undefined)).toBe(false);
    expect(isValidCodeVerifier('a'.repeat(43))).toBe(true);
    expect(isValidCodeVerifier('a'.repeat(129))).toBe(false);
    expect(isValidCodeVerifier(`${'a'.repeat(43)} `)).toBe(false);
  });
});
