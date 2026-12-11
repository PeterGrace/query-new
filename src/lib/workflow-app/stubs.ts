import type { AppFiles } from './types';

/**
 * Placeholder modules for imports that don't exist yet.
 *
 * The builder writes an app one file at a time — App.tsx before the
 * components it imports — so the preview can show the real page assembling.
 * Until a component's file lands, its import resolves to a stub that renders
 * a "Building <Name>…" card in the component's place. Stubs live only in the
 * WebContainer (never saved) and are replaced by the real file when it's
 * written.
 */

const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'];

interface ImportSpec {
  source: string;
  defaultName: string | null;
  named: string[];
}

/** Relative imports in a module, skipping type-only ones. */
export function parseRelativeImports(code: string): ImportSpec[] {
  const out: ImportSpec[] = [];
  const re = /import\s+(type\s+)?([^'";]*?)\s*from\s*['"](\.{1,2}\/[^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    if (m[1]) continue; // import type { … }
    const clause = m[2].trim();
    const source = m[3];
    if (!clause || clause.startsWith('*')) {
      out.push({ source, defaultName: null, named: [] });
      continue;
    }
    const braces = /\{([^}]*)\}/.exec(clause);
    const defaultPart = clause.replace(/\{[^}]*\}/, '').replace(/,/g, '').trim();
    const named = braces
      ? braces[1]
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith('type '))
          .map((s) => s.split(/\s+as\s+/)[0].trim())
      : [];
    out.push({ source, defaultName: defaultPart || null, named });
  }
  return out;
}

/** Resolve `./components/Foo` from `src/App.tsx` → `src/components/Foo`. */
export function resolveRelative(fromPath: string, source: string): string {
  const parts = fromPath.split('/').slice(0, -1);
  for (const seg of source.split('/')) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function existing(base: string, present: Set<string>): string | null {
  if (present.has(base)) return base;
  for (const ext of EXTENSIONS) if (present.has(base + ext)) return base + ext;
  for (const ext of EXTENSIONS) if (present.has(`${base}/index${ext}`)) return `${base}/index${ext}`;
  return null;
}

/**
 * Stub modules for every relative import (in the app's own files) whose
 * target doesn't exist. `present` should include template paths so `./qn`
 * and friends never get stubbed.
 */
export function computeStubs(files: AppFiles, templatePaths: Iterable<string> = []): AppFiles {
  const present = new Set([...Object.keys(files), ...templatePaths]);
  const wanted = new Map<string, { defaultName: string | null; named: Set<string>; from: string }>();

  for (const [path, code] of Object.entries(files)) {
    if (!/\.(tsx?|jsx?)$/.test(path)) continue;
    for (const imp of parseRelativeImports(code)) {
      const base = resolveRelative(path, imp.source);
      if (existing(base, present)) continue;
      const entry = wanted.get(base) ?? { defaultName: null, named: new Set<string>(), from: path };
      entry.defaultName = entry.defaultName ?? imp.defaultName;
      imp.named.forEach((n) => entry.named.add(n));
      wanted.set(base, entry);
    }
  }

  const stubs: AppFiles = {};
  for (const [base, spec] of wanted) {
    const stubPath = /\.(tsx?|jsx?)$/.test(base) ? base : `${base}.tsx`;
    stubs[stubPath] = renderStub(stubPath, spec.defaultName, [...spec.named]);
  }
  return stubs;
}

function renderStub(path: string, defaultName: string | null, named: string[]): string {
  const fileName = path.split('/').pop()!.replace(/\.(tsx?|jsx?)$/, '');
  const label = defaultName ?? named.find((n) => /^[A-Z]/.test(n)) ?? fileName;
  const lines = [
    '// query.new build placeholder — replaced when the builder writes this file.',
    `const __Building = (_props: Record<string, unknown>) => (`,
    `  <div className="rounded-xl border border-dashed bg-card p-5 animate-pulse" data-qn-placeholder="${label}">`,
    `    <div className="flex items-center gap-2 text-xs text-muted-foreground">`,
    `      <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />`,
    `      Building ${label}…`,
    `    </div>`,
    `    <div className="mt-3 h-24 rounded-md bg-muted" />`,
    `  </div>`,
    `);`,
    'export default __Building;',
  ];
  for (const n of named) {
    // Components get the placeholder; anything else (helpers, formatters,
    // constants) gets an inert function so call sites don't crash.
    lines.push(/^[A-Z]/.test(n) ? `export const ${n} = __Building;` : `export const ${n} = (..._args: unknown[]): any => '';`);
  }
  return lines.join('\n') + '\n';
}
