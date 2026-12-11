import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// next build rejects a route file that exports anything but its handlers and
// segment config ("is not a valid Route export field"). tsc and vitest don't
// see that check, so a shared constant or helper exported from a route passes
// them and only fails the Docker build. Mirrors the fields Next's types plugin
// allows (next/dist/build/webpack/plugins/next-types-plugin).

const APP = join(process.cwd(), 'src/app');

const ALLOWED = new Set([
  'GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'DELETE', 'PATCH',
  'config', 'generateStaticParams', 'unstable_prefetch', 'revalidate', 'dynamic',
  'dynamicParams', 'fetchCache', 'preferredRegion', 'runtime', 'maxDuration',
]);

function routes(): string[] {
  return readdirSync(APP, { recursive: true, encoding: 'utf8' })
    .filter((path) => /(^|\/)route\.tsx?$/.test(path))
    .sort();
}

/** The names a module exports at runtime (type-only exports are erased). */
export function valueExports(source: string): string[] {
  const file = ts.createSourceFile('route.ts', source, ts.ScriptTarget.Latest);
  const names: string[] = [];
  for (const node of file.statements) {
    if (ts.isExportDeclaration(node)) {
      if (node.isTypeOnly) continue;
      if (!node.exportClause) names.push('*');
      else if (ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) if (!el.isTypeOnly) names.push(el.name.text);
      } else names.push(node.exportClause.name.text);
      continue;
    }
    if (ts.isExportAssignment(node)) {
      names.push('default');
      continue;
    }
    const exported = ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) names.push(decl.name.text);
      }
    } else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) && node.name) {
      names.push(node.name.text);
    }
  }
  return names;
}

describe('app route files', () => {
  const files = routes();

  it('finds the routes', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it.each(files)('%s exports only handlers and segment config', (route) => {
    const extra = valueExports(readFileSync(join(APP, route), 'utf8')).filter((name) => !ALLOWED.has(name));
    expect(extra).toEqual([]);
  });
});
