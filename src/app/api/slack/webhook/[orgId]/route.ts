import { NextRequest } from 'next/server';
import { handleSlackWebhook } from '@/lib/slack/webhook';

// Disable body parsing so we can read raw bytes for HMAC verification
export const runtime = 'nodejs';

type Params = { params: Promise<{ orgId: string }> };

// One org's Slack app: the Request URL its admin pastes into Event
// Subscriptions (shown on Settings → Admin → Connectors). Verified with that
// org's signing secret; an id that names no org, or an org without Slack, is
// refused like a bad signature.
export async function POST(request: NextRequest, { params }: Params) {
  const { orgId } = await params;
  return handleSlackWebhook(request, orgId);
}
