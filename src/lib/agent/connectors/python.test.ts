import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pythonConnector } from './python';
import type { ConnectorContext } from './types';
import { runPython, runPythonWithPlots } from '@/lib/python/runner';

vi.mock('@/lib/python/runner', () => ({
  runPython: vi.fn(),
  runPythonWithPlots: vi.fn(),
}));
vi.mock('@/lib/paper/assets', () => ({
  checkPaperAsset: vi.fn(),
  PaperAssetsFullError: class extends Error {},
  savePaperAsset: vi.fn(),
}));
vi.mock('@/lib/paper/access', () => ({ loadOwnOrgPaper: vi.fn() }));
vi.mock('@/lib/paper/run-figures', () => ({ rememberRunFigure: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  const result = { stdout: '', result: 1, error: null, duration_ms: 1 };
  vi.mocked(runPython).mockResolvedValue(result);
  vi.mocked(runPythonWithPlots).mockResolvedValue(result);
});

describe('Python tenant identity', () => {
  it.each([false, true])('uses the trusted org on the paper=%s path', async (paper) => {
    const context: ConnectorContext = {
      connectors: { config: undefined, deploymentEnv: false, secrets: async () => '', enabled: new Set(['python']) },
      orgId: 'trusted-org',
      ...(paper && { paperId: 'paper-id' }),
    };
    await pythonConnector.execute('execute_python', { code: 'result = 1', input_data: { x: 1 }, tenantId: 'untrusted-org' }, context);
    expect(paper ? runPythonWithPlots : runPython).toHaveBeenCalledWith('result = 1', { x: 1 }, 'trusted-org');
    expect(paper ? runPython : runPythonWithPlots).not.toHaveBeenCalled();
  });
});
