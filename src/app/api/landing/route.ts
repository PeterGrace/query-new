import { NextResponse } from 'next/server';
import { signedInSession } from '@/lib/auth/signed-in-session';
import { isAdmin } from '@/lib/admin';
import { hasUsableLlm, providerConfigIssue, resolveLlmProviderConfig } from '@/lib/agent/provider-config';
import { ensureProfile } from '@/lib/db/ensure-profile';
import { hasAppliedDraft } from '@/lib/onboarding/store';
import { getOrgSection } from '@/lib/org-config/current';
import { dbtRepo } from '@/lib/org-config/dbt';
import { getDeclaredPackConfig } from '@/lib/org-config/pack';
import { resolveOrgId } from '@/lib/orgs/context';
import { usesDeploymentSettings } from '@/lib/orgs/platform';
import { isWarehouseConfigured } from '@/lib/warehouse/adapters/snowflake/resolve';

/** A setup step an admin sees on the landing page; members get none. */
export type LandingHint = 'no-semantic-layer' | 'no-dbt';

/**
 * A step of a new install's setup, in order: Company & sign-in, warehouse,
 * LLM, drafted config. The LLM goes before the draft: without one the draft
 * has no descriptions, routing, knowledge or starter questions
 * (src/lib/onboarding/run.ts), and applying it closes the step anyway.
 */
export type SetupStepId = 'company' | 'warehouse' | 'llm' | 'draft';

export interface SetupStep {
  id: SetupStepId;
  done: boolean;
}

export interface LandingInfo {
  starterQuestions: string[];
  hints: LandingHint[];
  /** "Finish setup", for admins of an install without a pack until every step is done; else empty. */
  setup: SetupStep[];
}

/**
 * For the landing page: the org's starter questions (org.starterQuestions) and,
 * for admins, the setup steps still open. The hints wait for a warehouse: until
 * one is connected, "Connect a database" (/api/warehouse/status) is the step.
 * While a new install's checklist shows, it is the guide: the hints would
 * repeat its draft step.
 */
export async function GET() {
  const session = await signedInSession();
  if (!session?.user?.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(await ensureProfile({ email: session.user.email }));
  const [starterQuestions, admin] = await Promise.all([readStarterQuestions(orgId), isAdmin(session.user.email, orgId)]);
  const warehouse = admin && (await warehouseConfigured(orgId));
  const setup = admin ? await firstRunSetup(orgId, warehouse) : [];
  const hints = warehouse && setup.length === 0 ? await openSetupSteps(orgId) : [];
  return NextResponse.json({ starterQuestions, hints, setup } satisfies LandingInfo);
}

// An unreadable section shows nothing rather than failing the landing page.
async function readStarterQuestions(orgId: string): Promise<string[]> {
  try {
    return (await getOrgSection(orgId, 'org'))?.starterQuestions ?? [];
  } catch (error) {
    console.warn(`[landing] starter questions not read: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
}

// A check that throws leaves the hints out rather than failing the page, and
// with it the members' starter questions.
async function warehouseConfigured(orgId: string): Promise<boolean> {
  try {
    return await isWarehouseConfigured(orgId);
  } catch (error) {
    console.warn(`[landing] warehouse status not read: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

/**
 * A new install's setup: one without ORG_CONFIG_PACK (a pack sets its install
 * up), until each step's result is there. Company & sign-in once the org
 * allows an email domain: the org section reads as defaults once any version
 * is saved (the Email page can save the first), so being there isn't enough;
 * the warehouse is the one the agent would use; the draft step is
 * done once a draft is applied (or the agent has an answer surface some
 * other way: catalog.answerSurface, or the ANSWER_SURFACE_* env); the LLM step once an llm section is saved (with an API key, for
 * an org other than the deployment's) or the deployment env provides one. A
 * section that can't be read counts as done: something was saved. A failed
 * draft lookup doesn't: it falls back to the answer surface. The pack, the
 * ANSWER_SURFACE_* env and the LLM env are the deployment org's: another org sees
 * its own steps (src/lib/orgs/platform.ts).
 */
async function firstRunSetup(orgId: string, warehouse: boolean): Promise<SetupStep[]> {
  const deploymentEnv = usesDeploymentSettings(orgId);
  if (deploymentEnv && process.env.ORG_CONFIG_PACK?.trim()) return [];
  const [org, catalog, llm, applied] = await Promise.allSettled([
    getOrgSection(orgId, 'org'),
    getOrgSection(orgId, 'catalog'),
    getOrgSection(orgId, 'llm'),
    hasAppliedDraft(orgId),
  ]);
  const present = (read: PromiseSettledResult<unknown>) => read.status === 'rejected' || read.value !== undefined;
  const steps: SetupStep[] = [
    { id: 'company', done: org.status === 'rejected' || (org.value?.allowedEmailDomains?.length ?? 0) > 0 },
    { id: 'warehouse', done: warehouse },
    { id: 'llm', done: deploymentEnv ? present(llm) || envLlmConfigured(orgId) : llm.status === 'rejected' || hasUsableLlm(orgId, llm.value) },
    {
      id: 'draft',
      done:
        (applied.status === 'fulfilled' && applied.value) ||
        catalog.status === 'rejected' ||
        Boolean(catalog.value?.answerSurface) ||
        (deploymentEnv && envAnswerSurface()),
    },
  ];
  return steps.every((s) => s.done) ? [] : steps;
}

/**
 * Whether the agent has an answer surface from the deployment env with no
 * catalog.answerSurface saved, as the scoping connector's health check
 * (src/lib/agent/connectors/scoping.ts) judges it.
 */
function envAnswerSurface(): boolean {
  return Boolean(process.env.ANSWER_SURFACE_DATABASE?.trim()) && Boolean(process.env.ANSWER_SURFACE_SCHEMAS?.split(',').some((s) => s.trim()));
}

/** Whether runs would get an LLM from the deployment env with no llm section saved: its key is set and the settings are valid. */
function envLlmConfigured(orgId: string): boolean {
  const llm = resolveLlmProviderConfig(undefined, orgId);
  const keyVar = llm.apiKeyRef.startsWith('env:') ? llm.apiKeyRef.slice('env:'.length) : null;
  return Boolean(keyVar && process.env[keyVar]?.trim()) && providerConfigIssue(llm) === null;
}

// Each read as the agent reads it (the prompts' semantic layer, the dbt tools'
// repo), so a hint shows exactly when the agent goes without. A hint whose
// setting can't be read is left out: it would be a guess.
async function openSetupSteps(orgId: string): Promise<LandingHint[]> {
  const deploymentEnv = usesDeploymentSettings(orgId);
  const [semantic, integrations] = await Promise.allSettled([
    getOrgSection(orgId, 'semantic').then((stored) => stored ?? (deploymentEnv ? getDeclaredPackConfig()?.semantic : undefined)),
    getOrgSection(orgId, 'integrations'),
  ]);
  const hints: LandingHint[] = [];
  if (semantic.status === 'fulfilled' && !semantic.value?.cubes.length) hints.push('no-semantic-layer');
  if (integrations.status === 'fulfilled') {
    const saved = integrations.value && { org: { integrations: integrations.value } };
    if (!dbtRepo(saved, deploymentEnv)) hints.push('no-dbt');
  }
  return hints;
}
