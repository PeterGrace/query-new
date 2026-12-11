import { pythonTools, executePythonSchema } from '../tools/python';
import { runPython, runPythonWithPlots } from '@/lib/python/runner';
import { checkPaperAsset, PaperAssetsFullError, savePaperAsset } from '@/lib/paper/assets';
import { loadOwnOrgPaper } from '@/lib/paper/access';
import { rememberRunFigure } from '@/lib/paper/run-figures';
import { builtinHealth } from './health';
import { unknownTool, type Connector, type ToolResult } from './types';

/**
 * A paper run may plot: its figures become images in the paper (src/lib/paper),
 * where they can be shown. Each is saved as an asset and returned by id, for
 * insert_paper_block to place.
 */
async function runForPaper(code: string, inputData: Record<string, unknown> | undefined, paperId: string, userId: string | undefined, orgId: string | undefined, runId: string | undefined): Promise<ToolResult> {
  const run = await runPythonWithPlots(code, inputData, orgId);
  const { images, ...rest } = run;
  if (!images?.length || !userId || !orgId) return { type: 'data', data: rest };
  const loaded = await loadOwnOrgPaper(paperId, { id: userId }, orgId);
  if (!loaded?.access.canEdit) return { type: 'data', data: { ...rest, figures_note: 'Figures were drawn but the user cannot add images to this paper.' } };
  const figures: { asset_id: string }[] = [];
  let full: string | undefined;
  for (const b64 of images) {
    const bytes = new Uint8Array(Buffer.from(b64, 'base64'));
    const check = checkPaperAsset(bytes);
    if (!check.ok) continue;
    try {
      const asset = await savePaperAsset({ paperId, orgId, content: bytes, contentType: check.contentType, source: 'agent', createdBy: userId });
      figures.push({ asset_id: asset.id });
      // Deleted at the run's end unless placed (run-figures.ts).
      if (runId) rememberRunFigure(runId, paperId, asset.id);
    } catch (err) {
      if (!(err instanceof PaperAssetsFullError)) throw err;
      full = err.message;
      break;
    }
  }
  const placeNote = 'Saved to the paper. Place each with insert_paper_block { kind: "image", asset_id, caption } in this run: figures not placed by its end are deleted.';
  return {
    type: 'data',
    data: { ...rest, figures, figures_note: full ? (figures.length ? `${placeNote} ${full}` : full) : placeNote },
  };
}

export const pythonConnector: Connector = {
  type: 'python',
  tools: pythonTools,
  promptSection: () => undefined,
  async execute(name, toolInput, { paperId, userId, orgId, runId }) {
    if (name !== 'execute_python') return unknownTool(name);
    const args = executePythonSchema.parse(toolInput);

    if (paperId) return runForPaper(args.code, args.input_data, paperId, userId, orgId, runId);

    // Reject visualization code - must use generate_chart instead
    const visualizationPatterns = [
      'matplotlib',
      'pyplot',
      'plt.',
      'plt,',
      'import plt',
      'seaborn',
      'plotly',
      'bokeh',
      '.plot(',
      '.bar(',
      '.pie(',
      '.scatter(',
      'figure(',
      'savefig',
    ];

    const codeLC = args.code.toLowerCase();
    for (const pattern of visualizationPatterns) {
      if (codeLC.includes(pattern.toLowerCase())) {
        return {
          type: 'error',
          error: `ERROR: Python visualization code detected (${pattern}). Charts created with matplotlib/pyplot cannot be displayed to the user. You MUST use the generate_chart tool instead to create visualizations. The generate_chart tool creates interactive charts that display directly in the UI.`,
        };
      }
    }

    return { type: 'data', data: await runPython(args.code, args.input_data, orgId) };
  },
  health: builtinHealth,
};
