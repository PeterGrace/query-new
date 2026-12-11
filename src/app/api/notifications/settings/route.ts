import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { profiles } from '@/lib/db/schema';
import { getEmailStatus } from '@/lib/email/settings';
import { hasSlack } from '@/lib/slack/credentials';

const PatchSchema = z
  .strictObject({ emailNotifications: z.boolean().optional(), slackThreadNotifications: z.boolean().optional() })
  .refine((body) => Object.keys(body).length > 0);

/**
 * The notifications panel's settings. `emailAvailable` is false while the org
 * has no email sender, `slackAvailable` while it has no Slack app: the panel
 * then shows that choice as unavailable.
 */
export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);

  const [[profile], email, slackAvailable] = await Promise.all([
    db
      .select({ emailNotifications: profiles.emailNotifications, slackThreadNotifications: profiles.slackThreadNotifications })
      .from(profiles)
      .where(eq(profiles.id, user.id)),
    getEmailStatus(orgId),
    hasSlack(orgId),
  ]);

  return NextResponse.json({
    emailNotifications: profile?.emailNotifications ?? false,
    emailAvailable: email.configured,
    slackThreadNotifications: profile?.slackThreadNotifications ?? true,
    slackAvailable,
  });
}

export async function PATCH(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  // It would change the impersonated person's setting.
  if (user.isImpersonating) return NextResponse.json({ error: 'Cannot change settings while impersonating' }, { status: 403 });

  const body = PatchSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  await db
    .update(profiles)
    .set({ ...body.data, updatedAt: new Date() })
    .where(eq(profiles.id, user.id));

  return NextResponse.json(body.data);
}
