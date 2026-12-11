import {
  MAX_STEP_ARTIFACTS,
  type PlanEdit,
  type PlanStep,
  type PlanStepStatus,
} from './types';

// Pure plan edits, kept apart from the store so they can be tested without a
// database. Every function returns new steps and never mutates its input.

/** An edit that refers to something the plan doesn't have; shown to the caller as is. */
export class PlanInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanInputError';
  }
}

/**
 * The next free step id. Sequential ("s1", "s2", …) so the model can refer to
 * them cheaply; numbered past the highest one in use, so a new step never
 * takes the id of one still in the plan.
 */
export function nextStepId(steps: Array<{ id?: string }>): string {
  let max = 0;
  for (const s of steps) {
    const n = s.id && /^s(\d+)$/.exec(s.id);
    if (n) max = Math.max(max, Number(n[1]));
  }
  return `s${max + 1}`;
}

export function newSteps(titles: Array<{ title: string }>): PlanStep[] {
  return titles.map((t, i) => ({ id: `s${i + 1}`, title: t.title, status: 'pending' as const }));
}

export interface StepUpdate {
  stepId: string;
  status: PlanStepStatus;
  note?: string;
  /** Appended to the step's links (deduped, newest kept). */
  artifactIds?: string[];
  messageId?: string;
}

export function applyStepUpdate(steps: PlanStep[], update: StepUpdate): PlanStep[] {
  const idx = steps.findIndex((s) => s.id === update.stepId);
  if (idx === -1) {
    throw new PlanInputError(`No step "${update.stepId}" in the plan. Step ids: ${steps.map((s) => s.id).join(', ')}.`);
  }
  const step = steps[idx];
  const next: PlanStep = { ...step, status: update.status };
  if (update.note !== undefined) {
    if (update.note) next.note = update.note;
    else delete next.note;
  }
  if (update.artifactIds?.length) {
    const merged = [...new Set([...(step.artifactIds ?? []), ...update.artifactIds])];
    next.artifactIds = merged.slice(-MAX_STEP_ARTIFACTS);
  }
  if (update.messageId) next.messageId = update.messageId;
  const out = [...steps];
  out[idx] = next;
  return out;
}

/**
 * Drop links to a reply and artifacts that were never saved (the run failed,
 * was cancelled, or ended without an answer). Returns null when no step had any.
 */
export function stripLinks(steps: PlanStep[], messageId: string | undefined, artifactIds: readonly string[]): PlanStep[] | null {
  const gone = new Set(artifactIds);
  return dropLinks(steps, (id) => id === messageId, (id) => gone.has(id));
}

/**
 * Drop links to a reply or artifacts that weren't saved, for a run whose
 * process died: only its memory knew which those were, so a link is kept only
 * when its row exists (`saved`). Returns null when every link has one.
 */
export function stripMissingLinks(
  steps: PlanStep[],
  saved: { messageIds: ReadonlySet<string>; artifactIds: ReadonlySet<string> },
): PlanStep[] | null {
  return dropLinks(steps, (id) => !saved.messageIds.has(id), (id) => !saved.artifactIds.has(id));
}

function dropLinks(steps: PlanStep[], goneMessage: (id: string) => boolean, goneArtifact: (id: string) => boolean): PlanStep[] | null {
  let changed = false;
  const out = steps.map((s) => {
    const keptArtifacts = s.artifactIds?.filter((id) => !goneArtifact(id));
    const dropMessage = s.messageId !== undefined && goneMessage(s.messageId);
    if (!dropMessage && keptArtifacts?.length === s.artifactIds?.length) return s;
    changed = true;
    const next: PlanStep = { ...s };
    if (dropMessage) delete next.messageId;
    if (keptArtifacts?.length) next.artifactIds = keptArtifacts;
    else delete next.artifactIds;
    return next;
  });
  return changed ? out : null;
}

/**
 * revise_plan: the steps in their new order. A step passed with an id keeps
 * everything it had (status, note, links) unless a new status is given; one
 * without an id is new. Steps left out are dropped.
 */
export function applyRevision(
  steps: PlanStep[],
  revised: Array<{ id?: string; title: string; status?: PlanStepStatus }>,
): PlanStep[] {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const unknown = revised.filter((s) => s.id && !byId.has(s.id)).map((s) => s.id);
  if (unknown.length > 0) {
    throw new PlanInputError(
      `Unknown step id(s): ${unknown.join(', ')}. Keep a step by passing its current id; leave id out for a new step.`,
    );
  }
  const out: PlanStep[] = [];
  for (const s of revised) {
    if (s.id) {
      const kept = byId.get(s.id)!;
      out.push({ ...kept, title: s.title, status: s.status ?? kept.status });
    } else {
      out.push({ id: nextStepId([...steps, ...out]), title: s.title, status: s.status ?? 'pending' });
    }
  }
  return out;
}

/**
 * A user's edit from the plan panel: the full step list as they see it. Ids
 * the plan doesn't have are refused (a stale copy); steps without one are new.
 * A kept step's status and note change only when the edit carries them (the
 * panel sends a status only for a step the user marked): the agent owns the
 * rest, so an edit can never put back a status the agent has since moved on.
 */
export function applyUserSteps(steps: PlanStep[], edited: NonNullable<PlanEdit['steps']>): PlanStep[] {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const unknown = edited.filter((s) => s.id && !byId.has(s.id)).map((s) => s.id);
  if (unknown.length > 0) throw new PlanInputError(`Unknown step id(s): ${unknown.join(', ')}.`);
  const out: PlanStep[] = [];
  for (const s of edited) {
    const kept = s.id ? byId.get(s.id)! : undefined;
    const step: PlanStep = {
      // Links are the agent's: an edit can't point a step at another artifact or message.
      ...(kept ?? {}),
      id: kept?.id ?? nextStepId([...steps, ...out]),
      title: s.title,
      status: s.status ?? kept?.status ?? 'pending',
    };
    if (s.note !== undefined) {
      if (s.note) step.note = s.note;
      else delete step.note;
    }
    out.push(step);
  }
  return out;
}

/** One line per change, for the steer that tells a running agent about a user's edit. */
export function describeChanges(before: { purpose: string; steps: PlanStep[] }, after: { purpose: string; steps: PlanStep[] }): string[] {
  const changes: string[] = [];
  if (before.purpose !== after.purpose) changes.push(`Purpose is now: ${after.purpose}`);
  const old = new Map(before.steps.map((s) => [s.id, s]));
  const kept = new Set(after.steps.map((s) => s.id));
  for (const s of before.steps) if (!kept.has(s.id)) changes.push(`Removed ${s.id}: ${s.title}`);
  for (const s of after.steps) {
    const was = old.get(s.id);
    if (!was) changes.push(`Added ${s.id}: ${s.title}`);
    else {
      if (was.title !== s.title) changes.push(`Renamed ${s.id}: ${s.title}`);
      if (was.status !== s.status) changes.push(`Marked ${s.id} ${s.status.replace('_', ' ')}`);
    }
  }
  const order = (steps: PlanStep[]) => steps.filter((s) => old.has(s.id) && kept.has(s.id)).map((s) => s.id).join(',');
  if (order(before.steps) !== order(after.steps)) changes.push('Reordered the steps');
  return changes;
}
