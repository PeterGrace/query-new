import * as Y from 'yjs';

type Ranges = Map<number, Array<{ clock: number; len: number }>>;

/** Each client's deleted ranges merged into disjoint [start, end) runs, sorted. */
function runs(ds: Ranges): Map<number, Array<[number, number]>> {
  const out = new Map<number, Array<[number, number]>>();
  for (const [client, items] of ds) {
    const sorted = [...items].sort((a, b) => a.clock - b.clock);
    const merged: Array<[number, number]> = [];
    for (const { clock, len } of sorted) {
      const last = merged.at(-1);
      if (last && clock <= last[1]) last[1] = Math.max(last[1], clock + len);
      else merged.push([clock, clock + len]);
    }
    out.set(client, merged);
  }
  return out;
}

function covers(merged: Array<[number, number]> | undefined, start: number, end: number): boolean {
  if (!merged) return false;
  let lo = 0;
  let hi = merged.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (merged[mid][0] <= start) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi >= 0 && merged[hi][1] >= end;
}

/**
 * Whether `missing` (`Y.encodeStateAsUpdate(doc, stateVectorOf(state))`) has
 * anything `state` lacks. Such a diff always carries the doc's whole delete
 * set, so for a document that ever had a deletion it is never the empty
 * 2 bytes: it adds something only with structs, or deletions `state` lacks.
 */
export function addsTo(missing: Uint8Array, state: Uint8Array): boolean {
  if (Y.parseUpdateMeta(missing).to.size > 0) return true;
  const { ds } = Y.decodeUpdate(missing);
  if (ds.clients.size === 0) return false;
  // The state's delete set alone: no structs past its own state vector.
  const known = runs(Y.decodeUpdate(Y.diffUpdate(state, Y.encodeStateVectorFromUpdate(state))).ds.clients);
  for (const [client, merged] of runs(ds.clients)) {
    for (const [start, end] of merged) if (!covers(known.get(client), start, end)) return true;
  }
  return false;
}
