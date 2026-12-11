import { researchTools, executeReviewAnalysis, executeDeepResearch, reviewAnalysisSchema, deepResearchSchema } from '../tools/research';
import { builtinHealth } from './health';
import { unknownTool, type Connector } from './types';

/** Second-opinion model calls over the analysis so far. */
export const researchConnector: Connector = {
  type: 'research',
  tools: researchTools,
  concurrencySafe: ['review_analysis', 'deep_research'],
  promptSection: () => undefined,
  async execute(name, toolInput, { userId, runId, orgId }) {
    if (!orgId) return { type: 'error', error: `${name} needs the run's org` };
    switch (name) {
      case 'review_analysis': {
        const args = reviewAnalysisSchema.parse(toolInput);
        return await executeReviewAnalysis(args, orgId, { userId, runId });
      }
      case 'deep_research': {
        const args = deepResearchSchema.parse(toolInput);
        return await executeDeepResearch(args, orgId, { userId, runId });
      }
      default:
        return unknownTool(name);
    }
  },
  health: builtinHealth,
};
