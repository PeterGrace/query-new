import { describe, expect, it } from 'vitest';
import { isActingAsSomeoneElse } from './acting-as';

describe('isActingAsSomeoneElse', () => {
  it('is false for a person acting as themselves', () => {
    expect(isActingAsSomeoneElse({ email: 'ann@acme.com' })).toBe(false);
    expect(isActingAsSomeoneElse({ email: 'ann@acme.com', isImpersonating: false })).toBe(false);
  });

  it("is true under an org admin's impersonation", () => {
    expect(isActingAsSomeoneElse({ email: 'ann@acme.com', isImpersonating: true })).toBe(true);
  });

  it("is true during a platform admin's support session, even without isImpersonating", () => {
    expect(isActingAsSomeoneElse({ email: 'ann@acme.com', isImpersonating: true, supportSessionId: 's-1' })).toBe(true);
    expect(isActingAsSomeoneElse({ email: 'ann@acme.com', supportSessionId: 's-1' })).toBe(true);
  });
});
