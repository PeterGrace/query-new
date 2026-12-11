import { describe, it, expect } from 'vitest';
import type { ChatMessage } from '@/types';
import {
  addPendingNote,
  markNoteRead,
  reloadKeepingNewSend,
  removePendingNote,
  renamePendingNote,
  replaceWithHistory,
  withoutNotesShownInReplies,
  withStreamingPlaceholder,
} from './streaming-placeholder';
import { USER_NOTE } from './tool-activity';

const step = (id: string) => ({ id, toolName: 'query_snowflake', label: 'Running query', status: 'done' as const });

const msg = (id: string, role: ChatMessage['role'], isStreaming?: boolean): ChatMessage => ({
  id,
  role,
  content: id,
  timestamp: new Date(0),
  ...(isStreaming ? { isStreaming } : {}),
});

describe('withStreamingPlaceholder', () => {
  it('appends a streaming reply after a saved one, so chunks do not edit it', () => {
    const out = withStreamingPlaceholder([msg('u1', 'user'), msg('a1', 'assistant')]);
    expect(out).toHaveLength(3);
    expect(out[2]).toMatchObject({ role: 'assistant', content: '', isStreaming: true });
  });

  it('appends after a trailing user message', () => {
    expect(withStreamingPlaceholder([msg('u1', 'user')])).toHaveLength(2);
  });

  it('is a no-op when the thread already ends in a streaming reply', () => {
    const prev = [msg('u1', 'user'), msg('s', 'assistant', true)];
    expect(withStreamingPlaceholder(prev)).toBe(prev);
    expect(withStreamingPlaceholder(prev, 'new')).toBe(prev);
  });

  // useChat routes a run's chart and block events to this id before the update commits.
  it('gives the new reply the id the caller chose', () => {
    expect(withStreamingPlaceholder([msg('u1', 'user'), msg('a1', 'assistant')], 'reply-1')[2].id).toBe('reply-1');
  });
});

describe('replaceWithHistory', () => {
  const history = [msg('u1', 'user'), msg('a1', 'assistant'), msg('u2', 'user')];

  it('keeps a streaming reply that arrived before the history', () => {
    const live = msg('s', 'assistant', true);
    expect(replaceWithHistory([msg('u2', 'user'), live], history)).toEqual([...history, live]);
  });

  it('does not keep a streaming reply the history already holds', () => {
    const saved = msg('a2', 'assistant');
    const done = { ...msg('s', 'assistant', true), savedId: 'a2' };
    expect(replaceWithHistory([done], [...history, saved])).toEqual([...history, saved]);
    expect(replaceWithHistory([msg('u2', 'user', true)], history)).toBe(history);
    expect(replaceWithHistory([msg('a1', 'assistant', true)], history)).toBe(history);
  });

  it('drops anything else that was there', () => {
    expect(replaceWithHistory([msg('x', 'user')], history)).toBe(history);
    expect(replaceWithHistory([], history)).toBe(history);
  });
});

describe('reloadKeepingNewSend', () => {
  const history = [msg('u1', 'user'), msg('a1', 'assistant')];
  const sentIds = new Set(['opt-u', 'opt-a']);
  const isNewSend = (m: ChatMessage) => sentIds.has(m.id);
  const sentUser = { ...msg('opt-u', 'user'), content: 'next q' };
  const sentReply = msg('opt-a', 'assistant', true);

  it('keeps a send made after the history was requested', () => {
    const current = [msg('x', 'user'), msg('y', 'assistant'), sentUser, sentReply];
    expect(reloadKeepingNewSend(current, history, isNewSend)).toEqual([...history, sentUser, sentReply]);
  });

  it('takes the saved user message over the optimistic one when the history read it', () => {
    const savedUser = { ...msg('u2', 'user'), content: 'next q' };
    expect(reloadKeepingNewSend([sentUser, sentReply], [...history, savedUser], isNewSend)).toEqual([
      ...history,
      savedUser,
      sentReply,
    ]);
  });

  it("keeps another run's streaming reply ahead of the send, with keepStreamingReply", () => {
    const live = msg('s', 'assistant', true);
    expect(reloadKeepingNewSend([msg('u1', 'user'), live, sentUser, sentReply], history, isNewSend, true)).toEqual([
      ...history,
      live,
      sentUser,
      sentReply,
    ]);
  });

  it('is the plain reload with no new send', () => {
    expect(reloadKeepingNewSend([msg('x', 'user')], history, isNewSend)).toBe(history);
    const live = msg('s', 'assistant', true);
    expect(reloadKeepingNewSend([live], history, isNewSend, true)).toEqual([...history, live]);
  });
});

describe('notes sent into a running reply', () => {
  const reply = (extra: Partial<ChatMessage> = {}): ChatMessage => ({ ...msg('reply', 'assistant', true), ...extra });

  it('waits on the streaming reply, not as a turn of its own', () => {
    const next = addPendingNote([msg('q', 'user'), reply()], { id: 'tmp', content: 'only EMEA' });
    expect(next.map((m) => m.id)).toEqual(['q', 'reply']);
    expect(next[1].pendingNotes).toEqual([{ id: 'tmp', content: 'only EMEA' }]);
  });

  it('does nothing when no reply is streaming', () => {
    const prev = [msg('q', 'user'), msg('a', 'assistant')];
    expect(addPendingNote(prev, { id: 'tmp', content: 'x' })).toBe(prev);
  });

  it('moves into the steps once read, matched by id', () => {
    let m = addPendingNote([reply({ toolActivities: [step('t1')] })], { id: 'tmp', content: 'only EMEA' });
    m = renamePendingNote(m, 'tmp', 'm1');
    m = markNoteRead(m, { messageId: 'm1', content: 'only EMEA', senderEmail: 'a@x.com' });
    expect(m[0].pendingNotes).toEqual([]);
    expect(m[0].toolActivities!.map((a) => a.id)).toEqual(['t1', 'm1']);
    expect(m[0].toolActivities![1]).toMatchObject({ toolName: USER_NOTE, label: 'only EMEA', senderEmail: 'a@x.com' });
  });

  it('matches by text when the read beats the POST response', () => {
    let m = addPendingNote([reply()], { id: 'tmp', content: 'only EMEA' });
    m = markNoteRead(m, { messageId: 'm1', content: 'only EMEA' });
    expect(m[0].pendingNotes).toEqual([]);
    // The late rename finds nothing to rename.
    expect(renamePendingNote(m, 'tmp', 'm1')[0].pendingNotes).toEqual([]);
  });

  it('is idempotent when the same read arrives twice (reconnect replay)', () => {
    const once = markNoteRead([reply()], { messageId: 'm1', content: 'x' });
    expect(markNoteRead(once, { messageId: 'm1', content: 'x' })[0].toolActivities).toHaveLength(1);
  });

  it('can be withdrawn', () => {
    const m = addPendingNote([reply()], { id: 'tmp', content: 'x' });
    expect(removePendingNote(m, 'tmp')[0].pendingNotes).toEqual([]);
  });
});

describe('withoutNotesShownInReplies', () => {
  const steerMsg = (id: string, steerStatus: ChatMessage['steerStatus']): ChatMessage => ({
    ...msg(id, 'user'),
    steerStatus,
  });

  it('hides a steer its reply already shows as a note', () => {
    const list = [
      msg('q', 'user'),
      steerMsg('m1', 'injected'),
      { ...msg('a', 'assistant'), toolActivities: [{ id: 'm1', toolName: USER_NOTE, label: 'x', status: 'done' as const }] },
    ];
    expect(withoutNotesShownInReplies(list).map((m) => m.id)).toEqual(['q', 'a']);
  });

  it('keeps a steer no reply shows (stopped run, or reply never saved)', () => {
    const list = [msg('q', 'user'), steerMsg('m1', 'discarded'), msg('a', 'assistant')];
    expect(withoutNotesShownInReplies(list)).toBe(list);
  });
});
