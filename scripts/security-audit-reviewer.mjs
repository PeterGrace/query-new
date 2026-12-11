#!/usr/bin/env node
import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Only reads regular files whose resolved path stays inside the snapshot. */
export function snapshotTools(cwd) {
  const root = realpathSync(cwd);
  return {
    read_file: {
      spec: {
        name: 'read_file',
        description: 'Read a snapshot file, optionally by 1-based line offset and limit.',
        inputSchema: {
          type: 'object',
          properties: { path: { type: 'string' }, offset: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1, maximum: 2000 } },
          required: ['path'],
          additionalProperties: false,
        },
      },
      isConcurrencySafe: true,
      execute: async (input) => {
        const { path: file, offset = 1, limit = 400 } = input ?? {};
        if (typeof file !== 'string' || !Number.isInteger(offset) || offset < 1 || !Number.isInteger(limit) || limit < 1 || limit > 2000) throw new Error('Invalid read_file arguments');
        const requested = path.resolve(root, file);
        const inside = (candidate) => {
          const relative = path.relative(root, candidate);
          return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
        };
        if (!inside(requested)) throw new Error('Path is outside the review snapshot');
        const resolved = realpathSync(requested);
        if (!inside(resolved)) throw new Error('Path is outside the review snapshot');
        const stat = statSync(resolved);
        if (!stat.isFile() || stat.size > 2_000_000) throw new Error('Only regular files up to 2 MB can be reviewed');
        const lines = readFileSync(resolved, 'utf8').split('\n');
        return lines.slice(offset - 1, offset - 1 + limit).map((line, i) => `${offset + i}: ${line}`).join('\n').slice(0, 200_000) + `\n(${lines.length} lines total)`;
      },
    },
  };
}

export async function runReviewer({ prompt, schema = undefined, cwd, model = undefined, timeoutMs = 600_000 }, env = process.env) {
  if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is required for the confined security reviewer');
  const { runHeadless } = await import('zidane/headless');
  const { anthropic } = await import('zidane/providers/anthropic');
  const tools = snapshotTools(cwd);
  return runHeadless({
    prompt, schema, cwd, model, timeoutMs, maxTurns: 50,
    provider: anthropic({ apiKey: env.ANTHROPIC_API_KEY, capabilities: { nativeWebSearch: undefined } }),
    // Never compose the basic preset or load project/user settings: they can
    // introduce shell, spawn, MCP, extensions and credential-bearing tools.
    preset: { name: 'security-review', system: 'Review security using only the supplied snapshot and read_file tool.', tools },
    tools,
    mcpServers: [],
  });
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  if (args[0] === '--version') {
    console.log('query.new confined security reviewer');
  } else {
    const value = (flag) => args[args.indexOf(flag) + 1];
    runReviewer({ prompt: value('-p'), schema: JSON.parse(readFileSync(value('--schema'), 'utf8')), cwd: value('--cwd'), model: args.includes('-m') ? value('-m') : undefined, timeoutMs: (args.includes('--timeout-ms') && Number(value('--timeout-ms'))) || 600_000 }).then(
      (result) => { console.log(JSON.stringify(result)); process.exitCode = result.status === 'completed' ? 0 : 1; },
      (error) => { console.error(error.message); process.exitCode = 1; },
    );
  }
}
