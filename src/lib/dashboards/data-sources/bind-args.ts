/**
 * Fetch-time filter push-down: resolves a widget's `argBindings` into concrete
 * tool arguments by assigning filter values onto a copy of the static args.
 *
 * Values are assigned onto the parsed object tree (never string-templated into
 * JSON) so types are preserved — a numeric filter stays a number, an array stays
 * an array — avoiding the type-loss and injection issues of textual substitution.
 */
import type { PushDownRole } from './registry';

/** Filter selections that mean "no constraint" and should not be pushed down. */
function isUnset(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    value === 'ALL' ||
    (Array.isArray(value) && value.length === 0)
  );
}

function coerce(value: unknown, role: PushDownRole): unknown {
  switch (role) {
    case 'csv':
      return Array.isArray(value) ? value.join(',') : value;
    case 'array':
      return Array.isArray(value) ? value : [value];
    case 'scalar':
    default:
      return value;
  }
}

export function bindToolArgs(
  staticArgs: Record<string, unknown>,
  argBindings: Record<string, string> | undefined,
  pushDown: Record<string, PushDownRole> | undefined,
  filterValues: Record<string, unknown>,
): Record<string, unknown> {
  const args: Record<string, unknown> = { ...staticArgs };
  if (!argBindings) return args;

  for (const [argName, paramName] of Object.entries(argBindings)) {
    const value = filterValues[paramName];
    if (isUnset(value)) continue;
    args[argName] = coerce(value, pushDown?.[argName] ?? 'scalar');
  }
  return args;
}
