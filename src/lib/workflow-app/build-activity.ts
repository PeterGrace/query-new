import { toolActivityLabel } from '@/lib/tool-activity';
import { canonicalToolName, RUN_SQL_TOOL } from '@/lib/agent/tool-names';

/**
 * What the builder is doing right now, derived from its tool stream — drives
 * the build view over the preview (wireframe + step feed + live code).
 */

export type BuildPhase = 'planning' | 'exploring' | 'wiring' | 'writing' | 'rendering';

export interface BuildStep {
  id: number;
  toolName: string;
  label: string;
  status: 'running' | 'done' | 'error';
}

export interface BuildActivity {
  active: boolean;
  phase: BuildPhase;
  steps: BuildStep[];
  /** Files from the most recent write_app_files call, for the code view. */
  writing: Array<{ path: string; contents: string }> | null;
  /** Bumped per write batch so the code view restarts its animation. */
  writeSeq: number;
  nextId: number;
}

export type BuildEvent =
  | { type: 'start' }
  | { type: 'tool_use'; toolName: string; input?: Record<string, unknown> }
  | { type: 'tool_result'; toolName: string; isError: boolean }
  | { type: 'rendered' }
  | { type: 'end' };

export const PHASE_TITLE: Record<BuildPhase, string> = {
  planning: 'Planning your app',
  exploring: 'Exploring your data',
  wiring: 'Connecting data',
  writing: 'Writing code',
  rendering: 'Rendering components',
};

const MAX_STEPS = 6;

/**
 * Tools whose success usually means "files come next". The builder writes
 * every file in one write_app_files call, and nothing streams while the model
 * composes it (often a minute or more), so without this the view would sit on
 * "Connecting data" and then flash straight to "Rendering".
 */
const LEADS_TO_WRITING = new Set(['save_app_query', 'delete_app_query', 'read_app_files']);

/** Typing animation timing — shared by CodeTyper and the "rendered" hold. */
export const TYPING = { maxMsPerFile: 2400, charsPerMs: 3, pauseMs: 350 };

/** How long CodeTyper takes to type out a batch of files. */
export function estimateTypingMs(files: Array<{ contents: string }>): number {
  return files.reduce((ms, f) => ms + Math.min(TYPING.maxMsPerFile, f.contents.length / TYPING.charsPerMs) + TYPING.pauseMs, 0);
}

export const initialBuildActivity: BuildActivity = {
  active: false,
  phase: 'planning',
  steps: [],
  writing: null,
  writeSeq: 0,
  nextId: 1,
};

export function phaseForTool(toolName: string): BuildPhase {
  switch (canonicalToolName(toolName)) {
    case 'list_tables':
    case 'describe_table':
    case RUN_SQL_TOOL:
    case 'get_metrics_docs':
    case 'check_data_availability':
      return 'exploring';
    case 'save_app_query':
    case 'delete_app_query':
      return 'wiring';
    case 'write_app_files':
      return 'writing';
    default:
      return 'planning';
  }
}

export function reduceBuildActivity(state: BuildActivity, event: BuildEvent): BuildActivity {
  switch (event.type) {
    case 'start':
      return { ...initialBuildActivity, active: true, writeSeq: state.writeSeq, nextId: state.nextId };

    case 'tool_use': {
      if (!state.active) return state;
      const step: BuildStep = { id: state.nextId, toolName: event.toolName, label: toolActivityLabel(event.toolName, event.input), status: 'running' };
      const next: BuildActivity = {
        ...state,
        phase: phaseForTool(event.toolName),
        steps: [...state.steps, step].slice(-MAX_STEPS),
        nextId: state.nextId + 1,
      };
      if (event.toolName === 'write_app_files') {
        const files = Array.isArray(event.input?.files) ? (event.input.files as Array<{ path?: unknown; contents?: unknown }>) : [];
        next.writing = files
          .filter((f) => typeof f.path === 'string' && typeof f.contents === 'string')
          .map((f) => ({ path: f.path as string, contents: f.contents as string }));
        next.writeSeq = state.writeSeq + 1;
      }
      return next;
    }

    case 'tool_result': {
      if (!state.active) return state;
      // Tool calls can run in parallel; settle the oldest running step of this tool.
      const idx = state.steps.findIndex((s) => s.toolName === event.toolName && s.status === 'running');
      const steps = state.steps.map((s, i) => (i === idx ? { ...s, status: event.isError ? ('error' as const) : ('done' as const) } : s));
      const othersRunning = steps.some((s) => s.status === 'running');
      let phase = state.phase;
      if (event.toolName === 'write_app_files' && !event.isError) phase = 'rendering';
      else if (!event.isError && !othersRunning && LEADS_TO_WRITING.has(event.toolName)) {
        // Anticipated: a fresh batch of files is being composed.
        return { ...state, steps, phase: 'writing', writing: null };
      }
      return { ...state, steps, phase };
    }

    case 'rendered':
      // Files are written one per turn, so after one renders the next is
      // usually being composed.
      return state.active && state.phase === 'rendering' ? { ...state, phase: 'writing', writing: null } : state;

    case 'end':
      return { ...state, active: false, steps: state.steps.map((s) => (s.status === 'running' ? { ...s, status: 'done' } : s)) };
  }
}
