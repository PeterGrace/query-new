import { canonicalToolName } from '../../../src/lib/agent/tool-names';
import type { EvalTrace, GradeResult, WorkflowExpectations, WorkflowWrite } from '../types';

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function fieldsOf(input: Record<string, unknown>): Partial<WorkflowWrite> {
  return {
    name: typeof input.name === 'string' ? input.name : undefined,
    description: typeof input.description === 'string' ? input.description : undefined,
    systemPrompt: typeof input.system_prompt === 'string' ? input.system_prompt : undefined,
    allowedTools: Array.isArray(input.allowed_tools)
      ? input.allowed_tools.filter((t): t is string => typeof t === 'string')
      : undefined,
  };
}

/**
 * The workflow a builder run saved, as its create_workflow call defined it with
 * any later update_workflow calls merged on top (an update sends only the fields
 * it changes). The last create_workflow wins if the run created more than one.
 * Null when the run never called create_workflow.
 */
export function extractWorkflowWrite(trace: EvalTrace): WorkflowWrite | null {
  let current: WorkflowWrite | null = null;
  for (const call of trace.toolCalls) {
    const input = asRecord(call.input) ?? {};
    if (call.name === 'create_workflow') {
      current = { updates: 0, ...fieldsOf(input) };
    } else if (call.name === 'update_workflow' && current) {
      for (const [key, value] of Object.entries(fieldsOf(input))) {
        if (value !== undefined) Object.assign(current, { [key]: value });
      }
      current.updates += 1;
    }
  }
  return current;
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Grade the workflow definition a builder run actually saved — its name,
 * enabled tools and system prompt — instead of the agent's description of it.
 * Score is the fraction of checks that pass. A run that never built scores zero:
 * the other checks would pass vacuously against an empty workflow, so they are skipped.
 */
export function gradeWorkflow(exp: WorkflowExpectations, wf: WorkflowWrite | null): GradeResult {
  const checks: GradeResult['checks'] = [
    { name: 'created a workflow', passed: wf !== null, detail: wf ? undefined : 'no create_workflow call' },
  ];
  if (!wf) return { dimension: 'workflow', score: 0, checks };

  const name = wf.name ?? '';
  const tools = wf.allowedTools ?? [];
  // By current name: a case or a saved workflow can name a tool by its old name (tool-names.ts).
  const enabled = (tool: string) => tools.map(canonicalToolName).includes(canonicalToolName(tool));
  const prompt = wf.systemPrompt ?? '';

  if (exp.nameMatches) {
    const passed = exp.nameMatches.test(name);
    checks.push({ name: `name matches ${exp.nameMatches}`, passed, detail: passed ? undefined : `name was ${JSON.stringify(name)}` });
  }

  for (const tool of exp.toolsMustInclude ?? []) {
    const passed = enabled(tool);
    checks.push({ name: `enables ${tool}`, passed, detail: passed ? undefined : `allowed_tools: [${tools.join(', ')}]` });
  }

  for (const tool of exp.toolsMustNotInclude ?? []) {
    const passed = !enabled(tool);
    checks.push({ name: `does not enable ${tool}`, passed, detail: passed ? undefined : `allowed_tools: [${tools.join(', ')}]` });
  }

  if (exp.systemPromptMinWords !== undefined) {
    const n = wordCount(prompt);
    const passed = n >= exp.systemPromptMinWords;
    checks.push({ name: `system prompt ≥ ${exp.systemPromptMinWords} words`, passed, detail: `${n} words` });
  }

  for (const re of exp.systemPromptMustMatch ?? []) {
    const passed = re.test(prompt);
    checks.push({ name: `system prompt matches ${re}`, passed, detail: passed ? undefined : 'no match' });
  }

  const score = checks.filter((c) => c.passed).length / checks.length;
  return { dimension: 'workflow', score, checks };
}
