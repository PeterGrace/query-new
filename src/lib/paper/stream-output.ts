// Output a paper stream has queued and its reader hasn't taken, bounded per
// stream and for the whole process. A stream hands a chunk to the response
// only when the reader asks for the next one (pull), so everything it holds
// is counted here, the chunk the reader is taking included: an unread state
// line stays counted until the reader asks again. A chunk queued for many
// streams (a projection's shared line) counts once.

export interface OutputBudget {
  /** Counts `chunk` for one more stream; false (nothing counted) when a chunk not counted yet would pass the budget. */
  hold(chunk: Uint8Array): boolean;
  release(chunk: Uint8Array): void;
  readonly bytes: number;
}

export function outputBudget(maxBytes: number): OutputBudget {
  const held = new Map<Uint8Array, number>();
  let bytes = 0;
  return {
    hold(chunk) {
      const n = held.get(chunk) ?? 0;
      if (n === 0) {
        if (bytes + chunk.byteLength > maxBytes) return false;
        bytes += chunk.byteLength;
      }
      held.set(chunk, n + 1);
      return true;
    },
    release(chunk) {
      const n = held.get(chunk);
      if (!n) return;
      if (n > 1) {
        held.set(chunk, n - 1);
        return;
      }
      held.delete(chunk);
      bytes -= chunk.byteLength;
    },
    get bytes() {
      return bytes;
    },
  };
}

export interface StreamOutput {
  /** Queues a chunk; false when it would pass the stream's or the process's limit (the stream should be dropped). */
  write(chunk: Uint8Array): boolean;
  /** The stream's pull(): the reader took the last chunk and wants another. */
  pull(): void;
  /**
   * The stream is closing: drops what is queued (the reader reconnects for the
   * whole state, or stops) and hands over `last` alone, a small closing line
   * ('revoked', 'access') no longer counted, then calls `done` (closes the
   * controller). Handing the backlog over would keep up to maxBytes per stream
   * held past the budget. A chunk handed and not taken yet stays counted:
   * `last` and `done` wait for the reader to ask again.
   */
  end(last?: Uint8Array, done?: () => void): void;
  /** The reader is gone, or the stream dropped: gives back what it held (and runs a waiting `done`, without `last`). */
  clear(): void;
  /** Bytes this stream holds. */
  readonly bytes: number;
}

export function streamOutput(controller: ReadableStreamDefaultController<Uint8Array>, opts: { budget: OutputBudget; maxBytes: number }): StreamOutput {
  const queue: Uint8Array[] = [];
  let bytes = 0;
  /** Handed to the reader, not taken yet. */
  let taking: Uint8Array | null = null;
  let wanted = false;
  let cleared = false;
  let ended = false;
  /** What end() left for the reader's next ask. */
  let closing: { last?: Uint8Array; done?: () => void } | null = null;

  const hand = (chunk: Uint8Array) => {
    taking = chunk;
    controller.enqueue(chunk);
  };
  const drop = (chunk: Uint8Array) => {
    bytes -= chunk.byteLength;
    opts.budget.release(chunk);
  };

  return {
    write(chunk) {
      if (cleared || ended) return true;
      if (bytes + chunk.byteLength > opts.maxBytes || !opts.budget.hold(chunk)) return false;
      bytes += chunk.byteLength;
      if (wanted) {
        wanted = false;
        hand(chunk);
      } else {
        queue.push(chunk);
      }
      return true;
    },
    pull() {
      if (cleared) return;
      if (taking) drop(taking);
      taking = null;
      if (closing) {
        const { last, done } = closing;
        closing = null;
        cleared = true;
        if (last) controller.enqueue(last);
        done?.();
        return;
      }
      const next = queue.shift();
      if (next) hand(next);
      else wanted = true;
    },
    end(last, done) {
      if (cleared || ended) return;
      ended = true;
      for (const chunk of queue.splice(0)) drop(chunk);
      if (taking) {
        closing = { last, done };
        return;
      }
      cleared = true;
      if (last) controller.enqueue(last);
      done?.();
    },
    clear() {
      if (cleared) return;
      cleared = true;
      if (taking) drop(taking);
      taking = null;
      for (const chunk of queue.splice(0)) drop(chunk);
      const done = closing?.done;
      closing = null;
      done?.();
    },
    get bytes() {
      return bytes;
    },
  };
}
