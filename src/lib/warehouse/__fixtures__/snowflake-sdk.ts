import { Readable } from 'node:stream';
import SdkColumn from 'snowflake-sdk/dist/lib/connection/result/column.js';
import { toNativeType } from 'snowflake-sdk/dist/lib/connection/result/data_types.js';
import { vi } from 'vitest';

// A stand-in for snowflake-sdk's Connection whose values come from the pinned
// SDK's own Column, as in workflow-app-query.test.ts and snowflake.test.ts: the
// wire text Snowflake sends, converted as the SDK does for name-keyed rows
// (executeQuery, under listTables and describeTable) or arrays with
// fetchAsString (SnowflakeClient.runQuery).
// No Snowflake account is used.

/** The session's output formats, as Snowflake's defaults. */
export const SDK_SESSION = {
  DATE_OUTPUT_FORMAT: 'YYYY-MM-DD',
  TIMESTAMP_NTZ_OUTPUT_FORMAT: 'YYYY-MM-DD HH24:MI:SS.FF3',
  TIMEZONE: 'America/Los_Angeles',
  BINARY_OUTPUT_FORMAT: 'HEX',
};

export interface WireColumn {
  name: string;
  type: string;
  scale?: number;
}

interface ExecuteOptions {
  sqlText: string;
  binds?: unknown[];
  streamResult?: boolean;
  rowMode?: string;
  fetchAsString?: string[];
  complete: (err: Error | null, stmt?: unknown, rows?: unknown[]) => void;
}

type SdkValues = { _getRowValue(row: object): unknown; _getRowValueAsString(row: object): unknown; getName(): string; getType(): string };

export type WireAnswer = { columns: WireColumn[]; rows: (string | null)[][]; error?: Error };

/**
 * A connection answering every statement with `answer(sql)`'s columns and wire rows; `error` fails the statement.
 * SHOW PARAMETERS for the session's STATEMENT_TIMEOUT_IN_SECONDS answers Snowflake's default, and isn't in `execute`.
 * `streamed`: the row ranges each streamed statement streamed. `connection` is typed `never` so it passes for the
 * SDK's (only the adapter names that type: snowflake-imports.test.ts).
 */
export function sdkConnection(answer: (sql: string) => WireAnswer) {
  const streamed: { start: number; end: number }[] = [];
  const execute = vi.fn((options: ExecuteOptions) => {
    const wire = answer(options.sqlText);
    const columns = wire.columns.map(
      (c, index) =>
        new SdkColumn({
          columnMetadata: { name: c.name, type: c.type, nullable: true, scale: c.scale ?? 0, precision: 38 },
          index,
          statementParameters: SDK_SESSION,
          resultVersion: '1',
          onPrecisionLoss: () => {},
          onNonJsonCompliantVariant: () => {},
        }) as unknown as SdkValues,
    );
    // fetchAsString names native types as 'Number', 'Date'; toNativeType gives 'NUMBER', 'DATE'.
    const asString = new Set((options.fetchAsString ?? []).map((t) => t.toUpperCase()));
    const toRow = (values: (string | null)[]) => {
      // A copy: the SDK caches converted values in the row in place.
      const row = { values: [...values], _arrayProcessedColumns: [] };
      const value = (c: SdkValues) => (asString.has(toNativeType(c.getType())) ? c._getRowValueAsString(row) : c._getRowValue(row));
      if (options.rowMode === 'array') return columns.map(value);
      // As the SDK builds a name-keyed row: a later column of the same name overwrites the earlier one.
      return Object.fromEntries(columns.map((c) => [c.getName(), value(c)]));
    };
    const stmt = {
      cancel: (callback?: () => void) => callback?.(),
      getNumRows: () => wire.rows.length,
      getColumns: () => columns,
      streamRows: ({ start = 0, end = wire.rows.length - 1 }: { start?: number; end?: number } = {}) => {
        streamed.push({ start, end });
        return Readable.from(wire.rows.slice(start, end + 1).map(toRow), { objectMode: true });
      },
    };
    // Without streamResult the SDK hands every row to complete (connection.ts executeQuery: an uncapped query).
    queueMicrotask(() => (wire.error ? options.complete(wire.error) : options.complete(null, stmt, options.streamResult ? undefined : wire.rows.map(toRow))));
    return stmt;
  });
  const connection = {
    execute(this: unknown, options: ExecuteOptions) {
      if (!options.sqlText.startsWith('SHOW PARAMETERS')) return execute.call(this, options);
      queueMicrotask(() => options.complete(null, {}, [{ value: '172800' }]));
      return { cancel: () => {} };
    },
    destroy: (callback: (err?: Error) => void) => callback(),
  };
  return { connection: connection as never, execute, streamed };
}
