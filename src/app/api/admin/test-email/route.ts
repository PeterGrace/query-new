import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/require-admin';
import { EmailSendError, sendEmail } from '@/lib/email/send';
import { EmailNotConfiguredError, getEmailStatus } from '@/lib/email/settings';
import { testEmail } from '@/lib/email/templates';

// The admin check behind Settings → Email: GET says which sender is configured
// (never its credentials), POST sends a test email to the admin asking. Each
// POST sends a real email, so it is limited per admin: one at a time, and
// TESTS_PER_WINDOW per WINDOW_MS. Per process, which is enough to stop a stuck
// button or a script from spending the provider's quota or reputation.

const TESTS_PER_WINDOW = 6;
const WINDOW_MS = 60_000;

declare global {
  var _emailTestLimits: { running: Set<string>; recent: Map<string, number[]> } | undefined;
}

function limits() {
  globalThis._emailTestLimits ??= { running: new Set(), recent: new Map() };
  return globalThis._emailTestLimits;
}

/** Reserves a test for `email`, or says why not. */
function admit(email: string): string | null {
  const { running, recent } = limits();
  if (running.has(email)) return 'A test email is already being sent. Wait for it to finish.';
  const now = Date.now();
  const inWindow = (recent.get(email) ?? []).filter((t) => now - t < WINDOW_MS);
  if (inWindow.length >= TESTS_PER_WINDOW) {
    recent.set(email, inWindow);
    return `Too many test emails (${TESTS_PER_WINDOW} a minute). Wait a minute and try again.`;
  }
  running.add(email);
  recent.set(email, [...inWindow, now]);
  return null;
}

export async function GET() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;
  return NextResponse.json(await getEmailStatus(orgId));
}

export async function POST() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;
  const { email } = admin;
  const refused = admit(email);
  if (refused) return NextResponse.json({ error: refused }, { status: 429 });
  try {
    await sendEmail(orgId, email, testEmail({ requestedBy: email }));
    return NextResponse.json({ sent: true, to: email });
  } catch (err) {
    // These two messages name settings, never values, and sendEmail logged the send failure.
    if (err instanceof EmailNotConfiguredError) return NextResponse.json({ error: err.message }, { status: 409 });
    if (err instanceof EmailSendError) return NextResponse.json({ error: err.message }, { status: 502 });
    // Anything else is unvetted: the detail goes to the server log only.
    console.error('[email] test email failed:', err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: 'The test email could not be sent. The server log has the details.' }, { status: 500 });
  } finally {
    limits().running.delete(email);
  }
}
