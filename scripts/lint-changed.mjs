#!/usr/bin/env node
/**
 * Lints the files a pull request changes and fails only on errors it adds
 * (the lint workflow). Some files carry older react-hooks findings; a PR that
 * touches one of them shouldn't answer for findings it didn't write, but one
 * that adds one must still fail.
 *
 *   node scripts/lint-changed.mjs [base] [head]   # defaults: HEAD^1 HEAD^2, the merge checkout's parents
 *   node scripts/lint-changed.mjs origin/main HEAD  # your branch, from its checkout
 *
 * The files changed between base...head are linted as they are in the working
 * tree, and again as they are at base (a renamed file at its old path, a new
 * one as empty). A file fails when it has more errors for some rule than at
 * base: the count per rule, not lines, so moved code isn't a new error.
 * Warnings never fail, as with eslint itself, except for the RATCHETED rules.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const EXTENSIONS = ['*.ts', '*.tsx', '*.js', '*.jsx', '*.mjs', '*.cjs'];

/**
 * Rules eslint.config.mjs demotes to warnings only so `npm run lint` passes on
 * the older code that breaks them; here they still count as errors, so a PR
 * cannot add new ones. Keep in sync with eslint.config.mjs (lint-changed.test.ts checks).
 */
export const RATCHETED = new Set([
  'react-hooks/set-state-in-effect',
  'react-hooks/refs',
  'react-hooks/preserve-manual-memoization',
  'react-hooks/immutability',
]);

const isError = (message) => message.severity === 2 || RATCHETED.has(message.ruleId);

/** `git diff --name-status -z` output as [{ path, basePath }]; basePath is null for a new file. */
export function parseNameStatus(output) {
  const fields = output.split('\0').filter((field) => field !== '');
  const files = [];
  for (let i = 0; i < fields.length; ) {
    const status = fields[i++];
    if (status.startsWith('R') || status.startsWith('C')) {
      const from = fields[i++];
      const to = fields[i++];
      files.push({ path: to, basePath: status.startsWith('R') ? from : null });
    } else {
      const file = fields[i++];
      files.push({ path: file, basePath: status === 'A' ? null : file });
    }
  }
  return files;
}

/** Errors (and RATCHETED warnings) per rule in ESLint messages; a parse error (no rule) counts as "fatal". */
export function errorCounts(messages) {
  const counts = new Map();
  for (const message of messages) {
    if (!isError(message)) continue;
    const rule = message.ruleId ?? 'fatal';
    counts.set(rule, (counts.get(rule) ?? 0) + 1);
  }
  return counts;
}

/**
 * The errors a change adds: for each file and rule with more errors than at
 * base, { path, rule, base, now, messages } (messages: every error of that
 * rule in the file now, since counts can't tell which one is new).
 */
export function addedErrors(files) {
  const added = [];
  for (const { path, messages, baseMessages } of files) {
    const now = errorCounts(messages);
    const before = errorCounts(baseMessages);
    for (const [rule, count] of now) {
      const base = before.get(rule) ?? 0;
      if (count > base) {
        added.push({ path, rule, base, now: count, messages: messages.filter((m) => isError(m) && (m.ruleId ?? 'fatal') === rule) });
      }
    }
  }
  return added;
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function baseText(base, basePath) {
  if (!basePath) return '';
  try {
    return git(['show', `${base}:${basePath}`]);
  } catch {
    return ''; // gone at base (deleted there since the PR branched)
  }
}

async function main() {
  const [base = 'HEAD^1', head = 'HEAD^2'] = process.argv.slice(2);
  const changed = parseNameStatus(git(['diff', '--name-status', '-z', '-M', '--diff-filter=ACMR', `${base}...${head}`, '--', ...EXTENSIONS]));
  if (changed.length === 0) {
    console.log('No lintable files changed.');
    return;
  }

  const { ESLint } = await import('eslint');
  const eslint = new ESLint({ warnIgnored: false });
  const files = [];
  for (const { path, basePath } of changed) {
    const [result] = await eslint.lintFiles([path]);
    const [baseResult] = await eslint.lintText(baseText(base, basePath), { filePath: path });
    files.push({ path, messages: result?.messages ?? [], baseMessages: baseResult?.messages ?? [] });
  }

  const added = addedErrors(files);
  const carried = files.reduce((sum, file) => sum + errorCounts(file.baseMessages).size, 0);
  if (added.length === 0) {
    console.log(`Linted ${files.length} changed files: no new errors${carried ? ' (errors these files already had at base are not counted)' : ''}.`);
    return;
  }
  for (const { path, rule, base: was, now, messages } of added) {
    console.log(`${path}: ${rule}, ${now} error${now === 1 ? '' : 's'} (base had ${was}):`);
    for (const m of messages) console.log(`  ${path}:${m.line}:${m.column}  ${m.message.split('\n')[0]}`);
  }
  console.log(`\n${added.length} rule${added.length === 1 ? '' : 's'} with new errors. Run: npx eslint <file>`);
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
