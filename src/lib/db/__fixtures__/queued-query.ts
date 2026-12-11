import type { SQL } from 'drizzle-orm';

/**
 * A drizzle query-builder stand-in for route tests: every method returns the
 * builder, and awaiting it resolves to the next entry of `results`, or [] once
 * the queue is empty. `onWhere` is given each WHERE condition and `onJoin` each
 * inner join's ON condition, so a test can render them to SQL.
 */
export function queuedQuery(results: unknown[][], onWhere?: (cond: SQL) => void, onJoin?: (cond: SQL) => void): unknown {
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(results.shift() ?? []);
      if (prop === 'where' && onWhere) return (cond: SQL) => (onWhere(cond), proxy);
      if (prop === 'innerJoin' && onJoin) return (_table: unknown, cond: SQL) => (onJoin(cond), proxy);
      return () => proxy;
    },
  });
  return proxy;
}
