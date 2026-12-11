import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/require-admin';
import {
  getUsageSummary,
  getUserTrend,
  getConversationTrend,
  getTokenTrend,
  getTokenSurfaceTrend,
  getTopUsers,
  getViewerSummary,
  getViewerTrend,
  getTimeSavedSummary,
  getTimeSavedTrend,
  getMcpUserTrend,
  getMcpCallTrend,
  getCsatSummary,
  getSpendSummary,
  getSpendTrend,
  getUserSpend,
  withUserSpend,
} from '@/lib/db/usage-queries';

export async function GET(request: NextRequest) {
  // Real session email, not the impersonated user: impersonating a non-admin
  // must not lock the admin out, nor grant a non-admin anything.
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;

  const { searchParams } = new URL(request.url);
  const requestedPeriod = searchParams.get('period');
  const period = requestedPeriod === 'week' || requestedPeriod === 'month' ? requestedPeriod : 'day';
  const requestedRange = Number(searchParams.get('range') ?? 30);
  const range = Number.isFinite(requestedRange) ? Math.max(1, Math.min(365, Math.floor(requestedRange))) : 30;

  const [summary, users, conversations, tokens, tokensBySurface, topUsers, viewerSummary, viewers, timeSaved, hoursSaved, mcpUsers, mcpCalls, csat, spendSummary, spend, userSpend] = await Promise.all([
    getUsageSummary(orgId),
    getUserTrend(orgId, period, range),
    getConversationTrend(orgId, period, range),
    getTokenTrend(orgId, period, range),
    getTokenSurfaceTrend(orgId, period, range),
    getTopUsers(orgId, range),
    getViewerSummary(orgId),
    getViewerTrend(orgId, period, range),
    getTimeSavedSummary(orgId),
    getTimeSavedTrend(orgId, period, range),
    getMcpUserTrend(orgId, period, range),
    getMcpCallTrend(orgId, period, range),
    getCsatSummary(orgId, range),
    getSpendSummary(orgId),
    getSpendTrend(orgId, period, range),
    getUserSpend(orgId, range),
  ]);

  return NextResponse.json({
    summary,
    viewerSummary,
    timeSaved,
    csat,
    spendSummary,
    trends: { users, conversations, tokens, tokensBySurface, spend, viewers, hoursSaved, mcpUsers, mcpCalls },
    topUsers: withUserSpend(topUsers, userSpend),
  });
}
