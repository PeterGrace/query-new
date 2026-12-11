import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ConnectorYamlEditError, isIntegrationName, settingsOfEdit, type ConnectorEdit, type IntegrationName } from '@/lib/org-config/connector-form';

// Shared by the Settings → Admin → Connectors routes.

export function integrationNameOr404(name: string): IntegrationName | NextResponse {
  return isIntegrationName(name) ? name : NextResponse.json({ error: `Unknown connector "${name}"` }, { status: 404 });
}

/** An edit from the form (`settings`) or the YAML editor (`yaml`), plus whatever `extra` adds. */
export function editBodySchema<T extends z.ZodRawShape>(extra: T) {
  return z.union([
    z.strictObject({ ...extra, settings: z.record(z.string(), z.unknown()) }),
    z.strictObject({ ...extra, yaml: z.string().max(100_000) }),
  ]);
}

export async function readJson(request: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
  try {
    return { ok: true, body: await request.json() };
  } catch {
    return { ok: false, response: NextResponse.json({ error: 'Body must be JSON' }, { status: 400 }) };
  }
}

/** The settings an edit sets, or a 400 for YAML that isn't a mapping. */
export function editedSettings(edit: ConnectorEdit): Record<string, unknown> | NextResponse {
  try {
    return settingsOfEdit(edit);
  } catch (err) {
    if (err instanceof ConnectorYamlEditError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
