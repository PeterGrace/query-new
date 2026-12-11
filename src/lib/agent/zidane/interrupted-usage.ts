import { AsyncLocalStorage } from 'node:async_hooks';
import type { Provider, StreamUsageSnapshot } from 'zidane';
import { recordClaudeCall, type RecordClaudeCallParams } from '@/lib/db/usage-recorder';

const childUsage = new AsyncLocalStorage<boolean>();

export function withSubagentUsage<T>(work: () => T): T {
  return childUsage.run(true, work);
}

// zidane 8.2.5 settles failed turns with zero usage and drops live usage before
// turn:after. Capture at the provider boundary because progress is throttled
// and not bubbled for children. Successful requests stay with turn:after.
export function accountInterruptedUsage(
  provider: Provider,
  base: Pick<RecordClaudeCallParams, 'userId' | 'runId' | 'orgId'>,
): Provider {
  return {
    ...provider,
    async stream(options, callbacks) {
      let usage: StreamUsageSnapshot = {};
      let outputChars = 0;
      let charsAtReportedOutput = 0;
      const source = childUsage.getStore() ? 'subagent' : 'main';
      let recorded = false;
      let recordedOnAbort = false;
      const record = () => {
        if (recorded) return;
        recorded = true;
        return recordClaudeCall({
          ...base,
          source,
          model: options.model,
          usage: {
            input_tokens: usage.inputTokens ?? 0,
            // A provider count may precede more text before the abort.
            output_tokens: (usage.outputTokens ?? 0) + Math.ceil((outputChars - charsAtReportedOutput) / 4),
            cache_creation_input_tokens: usage.cacheCreation ?? 0,
            cache_read_input_tokens: usage.cacheRead ?? 0,
          },
        });
      };
      // zidane can settle an aborted attempt before a provider rejects its stream.
      const onAbort = () => {
        if (recorded) return;
        recordedOnAbort = true;
        void record();
      };
      options.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const result = await provider.stream(options, {
          ...callbacks,
          onUsage(snapshot) {
            usage = { ...usage, ...snapshot };
            if (snapshot.outputTokens !== undefined) charsAtReportedOutput = outputChars;
            callbacks.onUsage?.(snapshot);
          },
          onText(delta) {
            outputChars += delta.length;
            callbacks.onText(delta);
          },
          onThinking(delta) {
            outputChars += delta.length;
            callbacks.onThinking?.(delta);
          },
        });
        // zidane returns a stream that resolves after abort as a success and turn:after
        // would record its usage again; zero it since the abort already recorded.
        return recordedOnAbort
          ? { ...result, usage: { ...result.usage, input: 0, output: 0, cacheRead: 0, cacheCreation: 0 } }
          : result;
      } catch (err) {
        await record();
        throw err;
      } finally {
        options.signal?.removeEventListener('abort', onAbort);
      }
    },
  };
}
