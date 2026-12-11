import { renderPlan, type SessionPlan } from './types';

/**
 * The `plan` section of a run's prompt (zidane/run.ts): the session plan's
 * purpose and progress, or empty when the session has none (an empty section
 * is left out of the prompt). Kept to the rendered plan plus one line.
 */
export function planPromptSection(plan: SessionPlan | null): { kind: string; label: string; text: string } {
  return {
    kind: 'plan',
    label: 'Working plan',
    text: plan
      ? `The working plan of this conversation, as it stands now. Keep it current with update_plan_step / revise_plan, and check your answer against its purpose.\n\n${renderPlan(plan)}`
      : '',
  };
}
