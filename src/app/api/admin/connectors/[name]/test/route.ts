import { NextResponse } from 'next/server';
import { CONNECTORS } from '@/lib/agent/connectors/registry';
import { checkConnectorSettings, CheckTimeoutError, createCheckLimiter, withTimeout } from '@/lib/agent/connectors/check-settings';
import { requireAdmin } from '@/lib/auth/require-admin';
import { usesDeploymentSettings } from '@/lib/orgs/platform';
import { OrgSecretError, resolveSecretRef } from '@/lib/org-config/secrets';
import { editBodySchema, editedSettings, integrationNameOr404, readJson } from '../../shared';

// Tests one connector's settings as submitted, unsaved: strict validation,
// each connector's health() under them, and whether every secret reference
// resolves. Secrets are resolved here and dropped; the response says only
// whether each one resolved, never a value.

const CHECK_TIMEOUT_MS = 10_000;
const allowCheck = createCheckLimiter();
const BodySchema = editBodySchema({});

async function secretProblem(ref: string, orgId: string): Promise<string | null> {
  try {
    await resolveSecretRef(ref, orgId);
    return null;
  } catch (err) {
    // Its messages name the reference, never a value; anything else may say more.
    return err instanceof OrgSecretError ? err.message : 'Could not read this secret';
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;
  const name = integrationNameOr404((await params).name);
  if (name instanceof NextResponse) return name;

  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = BodySchema.safeParse(json.body);
  if (!body.success) {
    return NextResponse.json({ error: 'Body must be {"settings": object} or {"yaml": string}' }, { status: 400 });
  }
  const settings = editedSettings(body.data);
  if (settings instanceof NextResponse) return settings;

  if (!allowCheck(admin.email)) {
    return NextResponse.json({ error: 'Too many tests. Wait a minute and try again.' }, { status: 429, headers: { 'Retry-After': '60' } });
  }

  try {
    const check = await withTimeout(
      checkConnectorSettings(name, settings, {
        connectors: CONNECTORS,
        secretProblem: (ref) => secretProblem(ref, orgId),
        deploymentEnv: usesDeploymentSettings(orgId),
      }),
      CHECK_TIMEOUT_MS,
    );
    return NextResponse.json(check);
  } catch (err) {
    if (err instanceof CheckTimeoutError) return NextResponse.json({ error: err.message }, { status: 504 });
    throw err;
  }
}
