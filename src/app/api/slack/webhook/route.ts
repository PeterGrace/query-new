import { NextRequest } from 'next/server';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { handleSlackWebhook } from '@/lib/slack/webhook';

// Disable body parsing so we can read raw bytes for HMAC verification
export const runtime = 'nodejs';

// The deployment's own org's Slack app, as set up before per-org URLs
// (SLACK_SIGNING_SECRET, or its saved integrations.slack). Other orgs use
// /api/slack/webhook/<orgId>.
export async function POST(request: NextRequest) {
  return handleSlackWebhook(request, SINGLE_ORG_ID);
}
