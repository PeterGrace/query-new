import { chartTools, executeGenerateChart, generateChartSchema } from '../tools/charts';
import { annotationProblem } from '@/lib/story/schema';
import { seriesProblem } from '@/lib/charts/series';
import { builtinHealth } from './health';
import { unknownTool, type Connector } from './types';

// generate_chart is not concurrency-safe: running calls in order keeps chart
// artifacts in the order the model asked for them.
export const chartsConnector: Connector = {
  type: 'charts',
  tools: chartTools,
  promptSection: () => undefined,
  async execute(name, toolInput) {
    if (name !== 'generate_chart') return unknownTool(name);
    const args = generateChartSchema.parse(toolInput);
    const result = executeGenerateChart(args);
    const problem = seriesProblem(result.chart) ?? annotationProblem(result.chart);
    if (problem) return { type: 'error', error: `Chart not drawn: ${problem}` };
    return { type: 'chart', chart: result.chart };
  },
  health: builtinHealth,
};
