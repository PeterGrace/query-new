import * as Y from 'yjs';

/** A paper's stored state (snapshot plus uncompacted rows); an append past it is refused. */
export const MAX_PAPER_BYTES = 25 * 1024 * 1024;
/** Ten times the 5,000-paragraph fixture (20,000 structs). */
export const MAX_PAPER_STRUCTS = 200_000;
/**
 * Structs one append may add to a paper already over MAX_PAPER_STRUCTS (only
 * papers stored before the cap can be), so history-heavy papers stay editable.
 * MAX_PAPER_BYTES still bounds them.
 */
export const OVER_CAP_HEADROOM = 10_000;
/**
 * New client ids one append may add. Ids never leave a document (compaction
 * keeps them), and every tab and server write adds one, so the total is
 * bounded by MAX_PAPER_STRUCTS instead: each id holds a struct or is charged one.
 */
export const MAX_NEW_CLIENTS = 2_000;

export class PaperTooLargeError extends Error {
  /** Uncompacted rows count toward the size: compacting may bring it under. */
  constructor(readonly compactable = false) {
    super(`This paper has reached its ${MAX_PAPER_BYTES / 1024 / 1024} MB limit, so the edit was not saved. Remove content or move some of it to a new paper.`);
    this.name = 'PaperTooLargeError';
  }
}

/** A PaperTooLargeError, so every caller that answers the size limit answers this too. */
export class PaperStructureError extends PaperTooLargeError {
  constructor() {
    super();
    this.message = `This paper has reached its structural limit (${MAX_PAPER_STRUCTS} Yjs structs, or ${MAX_NEW_CLIENTS} new client ids in one edit), so the edit was not saved. Move content to a new paper.`;
    this.name = 'PaperStructureError';
  }
}

function clientsOf(update: { structs: Array<{ id: { client: number } }>; ds: { clients: Map<number, unknown> } }): Set<number> {
  const clients = new Set(update.ds.clients.keys());
  for (const struct of update.structs) clients.add(struct.id.client);
  return clients;
}

/** Counts pending structs in the merged update as well as applied struct splits. */
export function assertPaperStructure(state: Uint8Array, update: Uint8Array): void {
  const storedUpdate = Y.decodeUpdate(state);
  const stored = clientsOf(storedUpdate);
  const limit = storedUpdate.structs.length > MAX_PAPER_STRUCTS ? storedUpdate.structs.length + OVER_CAP_HEADROOM : MAX_PAPER_STRUCTS;
  const merged = Y.mergeUpdates([state, update]);
  const decoded = Y.decodeUpdate(merged);
  const clients = clientsOf(decoded);
  // Delete-set-only clients hold no struct but persist (as pending deletes): charge each one.
  const check = (structs: number, withStructs: Set<number>) => {
    let added = 0;
    let structless = 0;
    for (const client of clients) {
      if (!stored.has(client)) added++;
      if (!withStructs.has(client)) structless++;
    }
    if (structs + structless > limit || added > MAX_NEW_CLIENTS) throw new PaperStructureError();
  };
  check(decoded.structs.length, new Set(decoded.structs.map((struct) => struct.id.client)));
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, merged);
    // Deletes can split one encoded struct into many in-memory structs.
    let structs = [...doc.store.clients.values()].reduce((n, items) => n + items.length, 0);
    const withStructs = new Set(doc.store.clients.keys());
    if (doc.store.pendingStructs) {
      const pending = Y.decodeUpdateV2(doc.store.pendingStructs.update);
      structs += pending.structs.length;
      for (const struct of pending.structs) {
        clients.add(struct.id.client);
        withStructs.add(struct.id.client);
      }
      for (const client of pending.ds.clients.keys()) clients.add(client);
    }
    for (const client of doc.store.clients.keys()) clients.add(client);
    if (doc.store.pendingDs) {
      for (const client of Y.decodeUpdateV2(doc.store.pendingDs).ds.clients.keys()) clients.add(client);
    }
    check(structs, withStructs);
  } finally {
    doc.destroy();
  }
}
