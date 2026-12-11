import { DIALECTS } from '@/lib/warehouse/dialects';
import type { RunConnection } from '@/lib/warehouse/run-connections';

/**
 * What the org's queries run on, for the server's and run_analysis's copy:
 * "the Snowflake data warehouse" with one Snowflake connection or none stored
 * (the env fallback), the engine's name with one of another, else each by label.
 */
export function connectedTo(connections: readonly Pick<RunConnection, 'label' | 'dialect'>[]): string {
  if (connections.length > 1) {
    const names = connections.map((c) => `${c.label} (${DIALECTS[c.dialect].label})`);
    return `the company's databases: ${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  }
  return `the ${connections.length === 1 ? DIALECTS[connections[0].dialect].label : 'Snowflake'} data warehouse`;
}
