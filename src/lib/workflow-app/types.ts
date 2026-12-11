/**
 * A workflow app is a small Vite + React + Tailwind project that runs in a
 * WebContainer in the viewer's browser. Only the agent-authored files are
 * stored; the scaffold (package.json, build config, the `src/qn/` bridge and
 * UI kit) is fixed by `src/lib/webcontainer/template.ts` and overlaid at
 * mount time, so an app can never change its own dependencies or bridge.
 */

/** path (relative, e.g. `src/App.tsx`) → file contents */
export type AppFiles = Record<string, string>;

export type AppQueryParamType = 'string' | 'number' | 'boolean' | 'date' | 'string[]';

export interface AppQueryParam {
  type: AppQueryParamType;
  /** Used when the app omits the param, and for the builder's test run. */
  default?: string | number | boolean | string[] | null;
  description?: string;
}

/**
 * A named, server-stored SQL query. The app can only run queries by name with
 * declared params — never raw SQL — so code in the sandbox cannot widen what
 * it reads from the warehouse.
 */
export interface AppQuery {
  description?: string;
  /** Read-only SQL with `:param` placeholders for declared params. */
  sql: string;
  params?: Record<string, AppQueryParam>;
  /** Columns seen on the builder's last test run — context for the agent. */
  columns?: string[];
  /**
   * The org connection the query was test-run on, and that the app runs it on
   * (W.8). Absent (saved by an older build): the org's default connection.
   */
  connectionId?: string;
}

export type AppQueries = Record<string, AppQuery>;

/** The shape `GET /api/workflows/[id]/app` returns. */
export interface WorkflowAppPayload {
  files: AppFiles;
  /** SQL is included for editors only; viewers get params + description. */
  queries: AppQueries;
  canEdit: boolean;
  updatedAt: string | null;
}
