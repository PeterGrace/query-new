import type { EvalCase, EvalMode, ToolExpectations } from './types';

/**
 * Run chat (analytics) eval cases in the dashboard builder too.
 *
 * Chat and the dashboard builder share their data knowledge
 * (src/lib/agent/prompts), so most chat cases are equally valid questions to
 * put to the builder. `EVAL_MODES` picks which modes a suite runs; each case
 * can supply a dashboard variant (extra/replaced expectations, a rubric note) or
 * opt out. Default is chat only, so existing runs cost the same as before.
 *
 *   EVAL_MODES=analytics            (default) chat cases as written
 *   EVAL_MODES=dashboard            only the dashboard mirrors
 *   EVAL_MODES=analytics,dashboard  both, side by side in one report
 */
export type MirrorMode = Extract<EvalMode, 'analytics' | 'dashboard'>;

/** Suffix that keeps a mirror's caseId distinct from the chat case (results, baseline). */
export const DASHBOARD_ID_SUFFIX = '@dashboard';

export function evalModes(env: string | undefined = process.env.EVAL_MODES): MirrorMode[] {
  if (!env?.trim()) return ['analytics'];
  const modes = env.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const m of modes) {
    if (m !== 'analytics' && m !== 'dashboard') {
      throw new Error(`EVAL_MODES entries must be "analytics" or "dashboard", got "${m}"`);
    }
  }
  return [...new Set(modes)] as MirrorMode[];
}

/** What changes when a chat case runs in the dashboard builder. */
export type DashboardVariant =
  | { skip: string }
  | Partial<Pick<EvalCase, 'expectTools' | 'expectWidgets' | 'passThreshold' | 'prompt'>> & {
      /** Appended to the chat rubric (dashboard-specific expectations). */
      rubricNote?: string;
    };

/** Add tool names to mustNotCall, keeping the rest of the expectations. */
export function withMustNotCall(exp: ToolExpectations | undefined, ...names: string[]): ToolExpectations {
  return { ...exp, mustNotCall: [...(exp?.mustNotCall ?? []), ...names] };
}

/** The dashboard-mode twin of a chat case, or null when the variant opts out. */
export function mirrorToDashboard(c: EvalCase, variant: DashboardVariant = {}): EvalCase | null {
  if ('skip' in variant) return null;
  const { rubricNote, ...overrides } = variant;
  return {
    ...c,
    ...overrides,
    id: `${c.id}${DASHBOARD_ID_SUFFIX}`,
    mode: 'dashboard',
    judgeRubric: c.judgeRubric && rubricNote ? `${c.judgeRubric}\n\n${rubricNote}` : c.judgeRubric,
  };
}

/** The chat case and variant each mirror expandModes made came from, for its UI override (overrides.ts). */
const mirrorSources = new WeakMap<EvalCase, { base: EvalCase; variant: DashboardVariant }>();

/** The chat case and variant `c` was mirrored from, when expandModes made it. */
export function mirrorSource(c: EvalCase): { base: EvalCase; variant: DashboardVariant } | undefined {
  return mirrorSources.get(c);
}

/**
 * Expand a list of chat cases across the requested modes. `variants` is keyed
 * by chat case id; a case with no entry mirrors unchanged. An opted-out mirror
 * comes back with `modeSkip` set, so the suite can register it as a visible
 * skip rather than dropping it silently. (Its own name, so it can't collide
 * with a suite's gating fields.)
 */
export function expandModes<T extends { case: EvalCase }>(
  items: T[],
  variants: Record<string, DashboardVariant> = {},
  modes: MirrorMode[] = evalModes(),
): (T & { modeSkip?: string })[] {
  const out: (T & { modeSkip?: string })[] = [];
  for (const item of items) {
    if (modes.includes('analytics')) out.push(item);
    if (modes.includes('dashboard')) {
      const variant = variants[item.case.id] ?? {};
      const mirror = mirrorToDashboard(item.case, variant);
      if (mirror) {
        mirrorSources.set(mirror, { base: item.case, variant });
        out.push({ ...item, case: mirror });
      }
      else
        out.push({
          ...item,
          case: { ...item.case, id: `${item.case.id}${DASHBOARD_ID_SUFFIX}`, mode: 'dashboard' },
          modeSkip: 'skip' in variant ? variant.skip : undefined,
        });
    }
  }
  return out;
}
