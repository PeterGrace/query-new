import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { labels } from '@/lib/db/schema';
import {
  findLabelById,
  findLabelByName,
  isLabelNameTaken,
  normalizeLabelColor,
  normalizeLabelDescription,
  normalizeLabelName,
  type LabelRow,
} from './queries';
import { colorForName } from './colors';
import { MAX_LABELS_PER_TARGET } from './limits';

type AttachBody = {
  labelId?: unknown;
  name?: unknown;
  description?: unknown;
  color?: unknown;
};

/**
 * Rejects an attach when it would push a target over the label cap. Re-attaching
 * a label the target already has is always allowed — it can't increase the count.
 */
export function checkLabelLimit(
  existing: { id: string }[],
  labelId: string,
  targetNoun: string,
): NextResponse | null {
  const alreadyAttached = existing.some((l) => l.id === labelId);
  if (alreadyAttached || existing.length < MAX_LABELS_PER_TARGET) return null;
  return NextResponse.json(
    { error: `A ${targetNoun} can have at most ${MAX_LABELS_PER_TARGET} labels.` },
    { status: 400 },
  );
}

/**
 * Resolves the label an attach request is targeting.
 *
 * `{ labelId }` looks up an existing label; `{ name }` finds it by name or
 * creates it on the spot (anyone may create a label). Creating this way never
 * touches an existing label's description — only the dedicated label endpoints
 * do that, and only for the owner or an admin.
 */
export async function resolveLabelForAttach(
  body: unknown,
  user: { id: string; email: string },
  orgId: string,
): Promise<{ label: LabelRow } | { response: NextResponse }> {
  const { labelId, name, description, color } = (body ?? {}) as AttachBody;

  if (typeof labelId === 'string' && labelId) {
    const existing = await findLabelById(labelId, orgId);
    if (!existing) {
      return { response: NextResponse.json({ error: 'Label not found' }, { status: 404 }) };
    }
    return { label: existing };
  }

  if ('error' in normalizeLabelName(name)) {
    return {
      response: NextResponse.json(
        { error: 'Provide either labelId or a label name' },
        { status: 400 },
      ),
    };
  }

  const found = await findOrCreateLabel({ name, description, color }, user, orgId);
  if ('error' in found) {
    return { response: NextResponse.json({ error: found.error }, { status: found.status }) };
  }
  return found;
}

/**
 * Finds a label of the org by name, case-insensitively, or creates it. The
 * description and color apply only to a label created here.
 */
export async function findOrCreateLabel(
  { name, description, color }: { name: unknown; description?: unknown; color?: unknown },
  user: { id: string; email: string },
  orgId: string,
): Promise<{ label: LabelRow } | { error: string; status: 400 | 409 }> {
  const nameResult = normalizeLabelName(name);
  if ('error' in nameResult) return { error: nameResult.error, status: 400 };

  const byName = await findLabelByName(nameResult.name, orgId);
  if (byName) return { label: byName };

  const descriptionResult = normalizeLabelDescription(description);
  if ('error' in descriptionResult) return { error: descriptionResult.error, status: 400 };

  const colorResult = normalizeLabelColor(color);
  if ('error' in colorResult) return { error: colorResult.error, status: 400 };

  try {
    const [created] = await db
      .insert(labels)
      .values({
        name: nameResult.name,
        description: descriptionResult.description,
        color: color === undefined ? colorForName(nameResult.name) : colorResult.color,
        ownerUserId: user.id,
        orgId,
      })
      .returning();
    return { label: { ...created, ownerEmail: user.email } };
  } catch (err) {
    // Lost a race against a concurrent create — the winner's label is the one
    // to attach.
    const raced = await findLabelByName(nameResult.name, orgId);
    if (!raced) {
      if (isLabelNameTaken(err)) {
        return { error: `A label named "${nameResult.name}" already exists.`, status: 409 };
      }
      throw err;
    }
    return { label: raced };
  }
}
