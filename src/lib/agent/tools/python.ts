import { z } from 'zod';

export const executePythonSchema = z.object({
  code: z.string().describe('Python code to execute'),
  input_data: z.record(z.string(), z.any()).optional().describe('Data to pass to the script as input_data variable'),
});

// Tool definition for Claude API. Executed server-side in a sandboxed Pyodide
// interpreter (see src/lib/python/runner.ts); the result comes back in the
// same tool call.
export const pythonTools = [
  {
    name: 'execute_python',
    description:
      'Run Python for data transformations and calculations that are awkward in SQL (statistics, reshaping, forecasting). pandas, numpy, scipy, scikit-learn (import sklearn), and statsmodels are available; nothing else can be installed. Pass data in via input_data (available as the `input_data` dict); assign the answer to a JSON-serializable `result` variable and/or print(). Returns { stdout, result, error, duration_ms }. Sandboxed: no network, no access to the host filesystem or environment, a wall-clock limit (30s by default) after which the run is killed. DO NOT use this for charts or visualizations - use generate_chart instead; matplotlib output cannot be displayed.',
    input_schema: {
      type: 'object' as const,
      properties: {
        code: {
          type: 'string',
          description: 'Python code to execute for data processing only. Set `result` to the value to return. DO NOT include matplotlib, pyplot, or any visualization code - use generate_chart tool instead.',
        },
        input_data: {
          type: 'object',
          description: 'Data to pass to the script as the input_data variable (available as a dict)',
        },
      },
      required: ['code'],
    },
  },
];
