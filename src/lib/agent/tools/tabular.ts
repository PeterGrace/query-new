import { z } from 'zod';

// run_sql hands the model rows as `{columns, rows: [[...]]}` because
// repeating every column name on every row roughly doubles the tokens. The
// tools that take data back (generate_chart, dashboard widgets) accept that
// shape as-is so the model can pass a result straight through instead of
// rewriting it as objects, and normalize it here before anything stores it.

export type RowObject = Record<string, unknown>;

// Bounded so a small input can't expand into millions of properties when it is
// turned into row objects. run_sql returns at most 1,000 rows.
export const columnarSchema = z
  .object({
    columns: z.array(z.string()).max(500),
    rows: z.array(z.array(z.unknown())).max(10_000),
  })
  .refine(({ columns, rows }) => rows.every((row) => row.length <= columns.length), {
    message: 'Each row must have at most one value per column',
  });

/** Row objects or a `{columns, rows}` table. */
export const rowsInputSchema = z.union([z.array(z.record(z.string(), z.any())), columnarSchema]);

/** JSON-schema counterpart of rowsInputSchema, for tool definitions the model sees. */
export function rowsInputJsonSchema(description: string) {
  return {
    description,
    oneOf: [
      { type: 'array', items: { type: 'object' } },
      {
        type: 'object',
        properties: {
          columns: { type: 'array', items: { type: 'string' } },
          rows: { type: 'array', items: { type: 'array' } },
        },
        required: ['columns', 'rows'],
      },
    ],
  };
}

export function toColumnar(columns: string[], rows: RowObject[]): { columns: string[]; rows: unknown[][] } {
  return { columns, rows: rows.map((row) => columns.map((column) => row[column])) };
}

/**
 * Normalize row objects or a `{columns, rows}` table to row objects. Anything
 * else is returned unchanged so the caller's own validation still applies.
 */
export function toRowObjects(value: z.infer<typeof rowsInputSchema>): RowObject[];
export function toRowObjects(value: unknown): unknown;
export function toRowObjects(value: unknown): unknown {
  const parsed = columnarSchema.safeParse(value);
  if (!parsed.success) return value;
  const { columns, rows } = parsed.data;
  return rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));
}
