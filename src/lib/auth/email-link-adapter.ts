import { and, eq, lt } from "drizzle-orm"
import type { Adapter } from "next-auth/adapters"
import { db } from "@/lib/db"
import { authVerificationTokens } from "@/lib/db/schema"

/**
 * The Auth.js adapter for email-link sign-in (src/lib/auth/email-link.ts),
 * set only while that method is offered. Sessions stay JWTs, so the only
 * state Auth.js needs from us is the pending links, in
 * app.auth_verification_tokens. Auth.js hands us its hash of each link's
 * token, never the token, and deletes the row when the link is used: one use,
 * and a used or expired link fails with ?error=Verification.
 *
 * Users live in app.profiles, created by ensureProfile on the first request
 * as for every other method; the adapter keeps no users or accounts. Its user
 * methods are the minimum Auth.js calls once an adapter is set, written so
 * every flow comes out as it does without one: no user is ever found, so
 * sign-in uses the provider's user as is (createUser returns it, linkAccount
 * stores nothing). getUserByEmail must find nobody: a user found by email
 * makes Auth.js refuse OAuth sign-ins (OAuthAccountNotLinked).
 */
export const emailLinkAdapter = {
  async createVerificationToken(verificationToken) {
    // Expired links are swept here rather than by a job: they only pile up when links are requested.
    await db.delete(authVerificationTokens).where(lt(authVerificationTokens.expires, new Date()))
    await db.insert(authVerificationTokens).values({
      identifier: verificationToken.identifier,
      tokenHash: verificationToken.token,
      expires: verificationToken.expires,
    })
    return verificationToken
  },

  async useVerificationToken({ identifier, token }) {
    // Our links always carry the address; one without can't match a row.
    if (!identifier) return null
    // Deleted on use, in one statement, so two concurrent clicks can't both succeed.
    // Auth.js checks `expires` itself.
    const [row] = await db
      .delete(authVerificationTokens)
      .where(and(eq(authVerificationTokens.identifier, identifier), eq(authVerificationTokens.tokenHash, token)))
      .returning()
    return row ? { identifier: row.identifier, token: row.tokenHash, expires: row.expires } : null
  },

  async getUserByEmail() {
    return null
  },
  async getUser() {
    return null
  },
  async getUserByAccount() {
    return null
  },
  async createUser(user) {
    return user
  },
  async linkAccount() {},
} satisfies Adapter
