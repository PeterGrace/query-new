import * as Y from 'yjs';
import { Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness';
import { AGENT_COLOR } from './colors';
import { ASSISTANT_NAME } from './assistant';
import { notifyPaper } from './sync';
import type { PaperAwarenessUser } from './types';

// The assistant ("query") shows up in a paper's presence while a run edits it, like any
// collaborator: an awareness state, relayed like a browser's. Editors drop it
// 30 s after the last one (Awareness's timeout), so a run that ends or dies
// needs no cleanup. One Awareness per run and process, for its clock.

const byRun = new Map<string, Awareness>();
const MAX_RUNS = 200;

export async function announceAgent(paperId: string, runId: string, status: string): Promise<void> {
  let awareness = byRun.get(runId);
  if (!awareness) {
    if (byRun.size >= MAX_RUNS) {
      const [oldest] = byRun.keys();
      byRun.get(oldest)?.destroy();
      byRun.delete(oldest);
    }
    awareness = new Awareness(new Y.Doc());
    byRun.set(runId, awareness);
  }
  const user: PaperAwarenessUser = { id: runId, name: ASSISTANT_NAME, email: '', color: AGENT_COLOR, agent: true, status };
  awareness.setLocalState({ user });
  const update = encodeAwarenessUpdate(awareness, [awareness.clientID]);
  await notifyPaper({ paperId, kind: 'awareness', clientId: `agent:${runId}`, awareness: Buffer.from(update).toString('base64') });
}
