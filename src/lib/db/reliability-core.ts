// Pure roll-ups for /usage/reliability. No DB or server imports: the client
// view imports it to switch between groupings without another request.

export type ReliabilityWindow = '24h' | '7d';

export const RELIABILITY_WINDOWS: readonly ReliabilityWindow[] = ['24h', '7d'];

export function parseReliabilityWindow(value: unknown): ReliabilityWindow {
  return value === '7d' ? '7d' : '24h';
}

/** One SQL row: agent attempts in a time bucket for one surface and model. */
export interface AttemptRow {
  bucket: string;
  surface: string;
  model: string;
  /** Successful agent turns (claude_calls, source main/subagent). */
  succeeded: number;
  /** Failed agent attempts (inference_errors rows). */
  failedAttempts: number;
  /** Turns that failed after all retries (inference_errors.final). */
  failedTurns: number;
}

/** One SQL row: finished runs in a time bucket for one surface. */
export interface RunRow {
  bucket: string;
  surface: string;
  completed: number;
  failed: number;
  cancelled: number;
}

export interface AttemptStats {
  key: string;
  succeeded: number;
  failedAttempts: number;
  failedTurns: number;
  /** succeeded / (succeeded + failedAttempts); null when there were none. */
  attemptSuccessRate: number | null;
  /** failedTurns / (succeeded + failedTurns); null when there were none. */
  turnFailureRate: number | null;
  /** Finished runs in this group; null for models (runs have no model). */
  runs: RunStats | null;
}

export interface RunStats {
  completed: number;
  failed: number;
  cancelled: number;
  /** completed / (completed + failed); null when there were none. */
  successRate: number | null;
}

export interface ReliabilityStats {
  totals: AttemptStats;
  runs: RunStats;
  byTime: AttemptStats[];
  byModel: AttemptStats[];
  bySurface: AttemptStats[];
}

const ratio = (num: number, den: number) => (den > 0 ? num / den : null);

/** 0.9512 -> "95.1%"; null (no traffic) -> "-". */
export const formatRate = (r: number | null) => (r === null ? '-' : `${(r * 100).toFixed(1)}%`);

function runStats(rows: RunRow[]): RunStats {
  const completed = rows.reduce((n, r) => n + r.completed, 0);
  const failed = rows.reduce((n, r) => n + r.failed, 0);
  const cancelled = rows.reduce((n, r) => n + r.cancelled, 0);
  return { completed, failed, cancelled, successRate: ratio(completed, completed + failed) };
}

function stats(key: string, rows: AttemptRow[], runs: RunRow[] | null): AttemptStats {
  const succeeded = rows.reduce((n, r) => n + r.succeeded, 0);
  const failedAttempts = rows.reduce((n, r) => n + r.failedAttempts, 0);
  const failedTurns = rows.reduce((n, r) => n + r.failedTurns, 0);
  return {
    key,
    succeeded,
    failedAttempts,
    failedTurns,
    attemptSuccessRate: ratio(succeeded, succeeded + failedAttempts),
    turnFailureRate: ratio(failedTurns, succeeded + failedTurns),
    runs: runs && runStats(runs),
  };
}

// Most failures first: the thing to look at during an incident.
const byFailures = (a: AttemptStats, b: AttemptStats) =>
  b.failedAttempts - a.failedAttempts || (b.runs?.failed ?? 0) - (a.runs?.failed ?? 0) || b.succeeded - a.succeeded;

/**
 * Roll attempt and run rows up into totals and the three breakdowns. `buckets`
 * is the full ordered list of time buckets in the window, so empty hours/days
 * show as zeros instead of disappearing from the chart.
 */
export function foldReliability(buckets: string[], attempts: AttemptRow[], runs: RunRow[]): ReliabilityStats {
  const models = [...new Set(attempts.map((r) => r.model))];
  // A surface can have runs but no calls (e.g. every run cancelled early).
  const surfaces = [...new Set([...attempts, ...runs].map((r) => r.surface))];
  return {
    totals: stats('total', attempts, null),
    runs: runStats(runs),
    byTime: buckets.map((b) => stats(b, attempts.filter((r) => r.bucket === b), runs.filter((r) => r.bucket === b))),
    byModel: models.map((m) => stats(m, attempts.filter((r) => r.model === m), null)).sort(byFailures),
    bySurface: surfaces
      .map((s) => stats(s, attempts.filter((r) => r.surface === s), runs.filter((r) => r.surface === s)))
      .sort(byFailures),
  };
}

/** Plain-language kinds of provider error, in the order the page lists them. */
export const ERROR_KINDS = {
  capacity: {
    label: 'Provider overloaded',
    meaning: 'AWS/Anthropic had no capacity for this model at that moment. Nothing we sent was wrong.',
    action:
      'Retries recover it only when it hits before any output; once the answer has started streaming, the turn fails. We already use the us cross-Region profile, so if it lasts, try another model or send AWS Support the request ids, model and time.',
  },
  quota: {
    label: 'Our quota hit',
    meaning: 'Requests or tokens went over the AWS account quota (other Bedrock traffic on the account may share it).',
    action: 'Fixable on our side: ask the account owner for a quota increase, or spread out bursts (evals, scheduled reports).',
  },
  provider: {
    label: 'Provider error',
    meaning:
      'Something failed inside AWS/Anthropic, or no response came in time. A very long answer can also hit the 30-minute stream limit.',
    action: 'Usually transient. If it lasts, check the AWS Health Dashboard and send the request ids to AWS.',
  },
  request: {
    label: 'Request rejected',
    meaning: 'The provider refused the request as we sent it (bad input, too long, permissions, model not available).',
    action: 'Retrying will not help. "Prompt too long" is trimmed and retried by the agent; anything else needs a code or config fix.',
  },
  network: {
    label: 'Connection problem',
    meaning: 'The connection between us and the provider dropped or timed out.',
    action: 'Usually transient. If it lasts, look at our network or the provider endpoint.',
  },
  other: {
    label: 'Unrecognised',
    meaning: 'An error type this page does not know yet.',
    action: 'Read the message and request id in the latest errors.',
  },
} as const;

export type ErrorKind = keyof typeof ERROR_KINDS;

// Anthropic API types and Bedrock exception names (x-amzn-errortype), so the
// kind is right whichever label the endpoint returns.
const KIND_BY_TYPE: Record<string, ErrorKind> = {
  overloaded_error: 'capacity',
  ServiceUnavailableException: 'capacity',
  ModelNotReadyException: 'capacity',
  rate_limit_error: 'quota',
  ThrottlingException: 'quota',
  ServiceQuotaExceededException: 'quota',
  TooManyRequestsException: 'quota',
  api_error: 'provider',
  InternalServerException: 'provider',
  ModelErrorException: 'provider',
  ModelTimeoutException: 'provider',
  ModelStreamErrorException: 'provider',
  timeout_error: 'provider',
  // zidane's watchdog: no first byte, an idle stream, or the 30-minute total limit
  OperationTimeoutError: 'provider',
  invalid_request_error: 'request',
  request_too_large: 'request',
  authentication_error: 'request',
  permission_error: 'request',
  not_found_error: 'request',
  ValidationException: 'request',
  AccessDeniedException: 'request',
  ResourceNotFoundException: 'request',
  UnrecognizedClientException: 'request',
};

/** Kind of a recorded error, from its type label, falling back to the HTTP status. */
export function errorKind(errorType: string | null, statusCode: number | null = null): ErrorKind {
  if (errorType && Object.hasOwn(KIND_BY_TYPE, errorType)) return KIND_BY_TYPE[errorType];
  if (errorType && /^(connection_|UND_ERR_|ECONN|EPIPE|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)|timeout/i.test(errorType)) return 'network';
  const status = statusCode ?? Number(/^http_(\d{3})$/.exec(errorType ?? '')?.[1] ?? NaN);
  if (status === 529 || status === 503) return 'capacity';
  if (status === 429) return 'quota';
  if (status >= 500 && status < 600) return 'provider';
  if (status >= 400 && status < 500) return 'request';
  return 'other';
}

/** Failed attempts of one kind per time bucket, from the error report's rows. */
export function attemptsOfKindByTime(
  rows: Array<{ date: string; errorType: string | null; statusCode: number | null; retried: number; final: number }>,
  kind: ErrorKind,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) if (errorKind(r.errorType, r.statusCode) === kind) out[r.date] = (out[r.date] ?? 0) + r.retried + r.final;
  return out;
}
