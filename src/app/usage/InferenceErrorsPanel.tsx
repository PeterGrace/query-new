import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FAILED_RUN_GROUP_LIMIT, type InferenceErrorReport } from '@/lib/db/usage-queries';
import { ERROR_KINDS, errorKind, formatRate, type ErrorKind, type ReliabilityWindow } from '@/lib/db/reliability-core';

// Same cell padding as the other /usage tables: first pr-4, middle px-4, last pl-4.
const thFirst = 'text-left py-2 pr-4 font-medium';
const thMid = 'text-left py-2 px-4 font-medium';
const thLast = 'text-left py-2 pl-4 font-medium';
const tdFirst = 'py-2 pr-4';
const tdMid = 'py-2 px-4';
const tdLast = 'py-2 pl-4';
const summary = 'cursor-pointer text-sm font-medium mb-2';

export function InferenceErrorsPanel({
  range,
  report,
  callsMade,
}: {
  range: ReliabilityWindow;
  report: InferenceErrorReport;
  /** Agent calls made in the window (succeeded + failed attempts), same snapshot as `report`. */
  callsMade: number;
}) {
  const period = range === '24h' ? 'last 24 hours' : 'last 7 days';
  const kinds = new Map<ErrorKind, { attempts: number; turnsFailed: number }>();
  for (const b of report.buckets) {
    const kind = errorKind(b.errorType, b.statusCode);
    const k = kinds.get(kind) ?? { attempts: 0, turnsFailed: 0 };
    kinds.set(kind, { attempts: k.attempts + b.retried + b.final, turnsFailed: k.turnsFailed + b.final });
  }
  const byKind = [...kinds].sort((a, b) => b[1].attempts - a[1].attempts);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-medium">Inference errors and failed runs ({period})</CardTitle>
        <p className="text-xs text-muted-foreground">
          One provider-error row is one agent attempt; the SDK may have retried that HTTP call up to twice more
          underneath it. The model prefix names the endpoint: <code>us.anthropic.</code> or <code>global.anthropic.</code>{' '}
          is Bedrock runtime, <code>anthropic.</code> is Bedrock Mantle. &quot;Turn failed&quot; with source main means the run
          failed; with source subagent the run carried on. If the database falls far behind, some retry rows are dropped,
          so &quot;Retried / recovered&quot; can undercount.
        </p>
      </CardHeader>
      <CardContent className="space-y-8">
        <section>
          <h3 className="text-sm font-medium mb-2">What went wrong</h3>
          {byKind.length === 0 ? (
            <p className="text-sm text-muted-foreground">No provider errors in the {period}.</p>
          ) : (
            <ul className="space-y-3">
              {byKind.map(([kind, n]) => (
                <li key={kind} className="rounded-lg border p-3 text-sm">
                  <p className="font-medium">
                    {ERROR_KINDS[kind].label}: {n.attempts}{' '}
                    of {callsMade} calls ({formatRate(n.attempts / callsMade)})
                    <span className="font-normal text-muted-foreground">, {n.turnsFailed} {n.turnsFailed === 1 ? 'turn' : 'turns'} failed after retries</span>
                  </p>
                  <p className="text-muted-foreground">{ERROR_KINDS[kind].meaning}</p>
                  <p className="text-muted-foreground">
                    <span className="font-medium text-foreground">What to do:</span> {ERROR_KINDS[kind].action}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <details>
          <summary className={summary}>
            <h3 className="inline">Provider errors by {range === '24h' ? 'hour' : 'day'}</h3>
          </summary>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th scope="col" className={thFirst}>{range === '24h' ? 'Hour' : 'Day'} (UTC)</th>
                  <th scope="col" className={thMid}>Surface</th>
                  <th scope="col" className={thMid}>Source</th>
                  <th scope="col" className={thMid}>Model</th>
                  <th scope="col" className={thMid}>Error</th>
                  <th scope="col" className={`${thMid} text-right`}>Retried / recovered</th>
                  <th scope="col" className={`${thLast} text-right`}>Turn failed</th>
                </tr>
              </thead>
              <tbody>
                {report.buckets.map((b) => (
                  <tr key={`${b.date}|${b.surface}|${b.source}|${b.model}|${b.errorType}`} className="border-b last:border-0">
                    <td className={tdFirst}>{b.date}</td>
                    <td className={tdMid}>{b.surface}</td>
                    <td className={tdMid}>{b.source}</td>
                    <td className={`${tdMid} font-mono text-xs`}>{b.model}</td>
                    <td className={tdMid}>{b.errorType}</td>
                    <td className={`${tdMid} text-right`}>{b.retried}</td>
                    <td className={`${tdLast} text-right`}>{b.final}</td>
                  </tr>
                ))}
                {report.buckets.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-4 text-center text-muted-foreground">
                      No provider errors in the {period}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </details>

        <details open>
          <summary className={summary}>
            <h3 className="inline">
              Failed runs (any reason): {report.failedRunsTotal}
              {report.failedRuns.length === FAILED_RUN_GROUP_LIMIT ? `, top ${FAILED_RUN_GROUP_LIMIT} error groups shown` : ''}
            </h3>
          </summary>
          <p className="text-xs text-muted-foreground mb-2">
            &quot;Captured&quot; counts runs with a recorded terminal provider error. Provider failures (including
            provider stream timeouts) should normally be captured; a terminal row can be lost if its insert fails or the
            server restarts while rows are queued. Runs failed by the stale-run sweeper or by database errors are expected
            to show 0. Only the first line of each error is shown. Deleted chats are not included.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th scope="col" className={thFirst}>Surface</th>
                  <th scope="col" className={thMid}>Error</th>
                  <th scope="col" className={`${thMid} text-right`}>Runs</th>
                  <th scope="col" className={`${thMid} text-right`}>Captured</th>
                  <th scope="col" className={thLast}>Last (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {report.failedRuns.map((f) => (
                  <tr key={`${f.surface}|${f.error}`} className="border-b last:border-0">
                    <td className={tdFirst}>{f.surface}</td>
                    <td className={`${tdMid} max-w-[360px] truncate`} title={f.error}>
                      {f.error}
                    </td>
                    <td className={`${tdMid} text-right`}>{f.runs}</td>
                    <td className={`${tdMid} text-right`}>{f.captured}</td>
                    <td className={`${tdLast} whitespace-nowrap`}>{f.lastAt}</td>
                  </tr>
                ))}
                {report.failedRuns.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-4 text-center text-muted-foreground">
                      No failed runs in the {period}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </details>

        <details>
          <summary className={summary}>
            <h3 className="inline">Latest 20 provider errors</h3>
          </summary>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th scope="col" className={thFirst}>Time (UTC)</th>
                  <th scope="col" className={thMid}>Surface</th>
                  <th scope="col" className={thMid}>Source</th>
                  <th scope="col" className={thMid}>Model</th>
                  <th scope="col" className={thMid}>Kind / status</th>
                  <th scope="col" className={`${thMid} text-right`}>Attempt</th>
                  <th scope="col" className={thMid}>Message</th>
                  <th scope="col" className={thLast}>Request ID</th>
                </tr>
              </thead>
              <tbody>
                {report.recent.map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className={`${tdFirst} whitespace-nowrap`}>{r.createdAt}</td>
                    <td className={tdMid}>{r.surface}</td>
                    <td className={tdMid}>
                      {r.source} {r.final ? '(turn failed)' : '(retried)'}
                    </td>
                    <td className={`${tdMid} font-mono text-xs`}>{r.model}</td>
                    <td className={tdMid}>
                      <div>{ERROR_KINDS[errorKind(r.errorType, r.statusCode)].label}</div>
                      <div className="text-xs text-muted-foreground">
                        {r.statusCode ?? '-'} {r.errorType ?? ''}
                      </div>
                    </td>
                    <td className={`${tdMid} text-right`}>{r.attempt ?? '-'}</td>
                    <td className={`${tdMid} max-w-[280px] truncate`} title={r.message}>
                      {r.message}
                    </td>
                    <td className={`${tdLast} font-mono text-xs`}>{r.requestId ?? '-'}</td>
                  </tr>
                ))}
                {report.recent.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-4 text-center text-muted-foreground">
                      No provider errors in the {period}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}
