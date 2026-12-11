import { describe, it, expect } from 'vitest';
import { executePythonSchema } from './python';

describe('execute_python schema', () => {
  it('accepts code + input_data', () => {
    const args = executePythonSchema.parse({
      code: 'result = sum(input_data["values"])',
      input_data: { values: [1, 2, 3] },
    });
    expect(args.code).toContain('sum');
    expect(args.input_data).toEqual({ values: [1, 2, 3] });
  });

  it('requires code', () => {
    expect(() => executePythonSchema.parse({ input_data: {} })).toThrow();
  });
});
