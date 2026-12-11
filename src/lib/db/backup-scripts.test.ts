import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

describe('retired in-schema backup writers', () => {
  it('refuses the TypeScript entry point without imports, env reads or database access', () => {
    const source = ts.createSourceFile('backup-all-tables.ts', readFileSync('scripts/backup-all-tables.ts', 'utf8'), ts.ScriptTarget.Latest, true);
    const statements = source.statements.filter((statement) => !ts.isExportDeclaration(statement));
    expect(statements).toHaveLength(1);
    expect(ts.isThrowStatement(statements[0])).toBe(true);
    expect(statements[0].getText(source)).toBe(
      "throw new Error('In-schema backups are disabled. Use the managed backup or pg_dump procedure in docs/DATA_DELETION.md.');",
    );
  });
});
