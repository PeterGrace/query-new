import { createHash } from "node:crypto"
import type { Provider } from "next-auth/providers"
import { runWithOrg } from "@/lib/db/org-context"
import { SIGN_IN_ORG_ID } from "@/lib/auth/sign-in-org"

const PROVIDERS = new Set(["google", "microsoft-entra-id", "oidc", "trusted-header", "credentials", "email-link", "setup"])

/** A sign-in's actor: account deletion rewrites it too (rewriteAuditLog). */
export function authenticatedActor(email: string): string {
  return `sha256:${createHash("sha256").update(email.trim().toLowerCase()).digest("hex")}`
}

/** Never persist credentials, provider payloads, IPs, or an unverified claimed identity. */
export async function recordAuthenticationEvent(
  outcome: "success" | "failure",
  provider?: string,
  authenticatedEmail?: string | null,
): Promise<void> {
  const event = {
    orgId: SIGN_IN_ORG_ID,
    actorEmail: outcome === "success" && authenticatedEmail
      ? authenticatedActor(authenticatedEmail)
      : outcome === "success" ? "system:auth:unavailable" : "system:auth",
    action: `sign_in.${outcome}`,
    metadata: { provider: provider && PROVIDERS.has(provider) ? provider : "unknown" },
  }
  try {
    // Lazy: auth is also imported by the database helpers.
    const { recordAuditEvent } = await import("@/lib/audit")
    await runWithOrg(SIGN_IN_ORG_ID, () => recordAuditEvent(event))
  } catch {
    // A stable alert key, never the DB error (which can contain query params).
    console.error("[audit] authentication_delivery_failed", JSON.stringify(event))
  }
}

/** Credentials can fail before Auth.js calls the signIn callback. */
export function auditCredentialFailures(providers: Provider[], failed: (provider?: string) => Promise<void>): Provider[] {
  return providers.map((provider) => {
    if (typeof provider !== "object" || provider.type !== "credentials") return provider
    const authorize = provider.authorize
    return {
      ...provider,
      async authorize(...args: Parameters<typeof authorize>) {
        try {
          const user = await authorize(...args)
          if (!user) await failed(provider.id)
          return user
        } catch (error) {
          await failed(provider.id)
          throw error
        }
      },
    }
  })
}
