import { describe, it, expect } from 'vitest';
import { isSidebarToggle, showsHistory, startsAsRail } from './sidebar';

function key(
  overrides: Partial<{
    key: string;
    shiftKey: boolean;
    altKey: boolean;
    metaKey: boolean;
    ctrlKey: boolean;
    target: EventTarget | null;
  }> = {}
) {
  return {
    key: 'b',
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    target: null,
    ...overrides,
  };
}

const textarea = { tagName: 'TEXTAREA', isContentEditable: false } as unknown as EventTarget;

describe('isSidebarToggle', () => {
  it('claims Cmd+B and Ctrl+B', () => {
    expect(isSidebarToggle(key({ metaKey: true }), true)).toBe(true);
    expect(isSidebarToggle(key({ ctrlKey: true }), false)).toBe(true);
  });

  it('ignores B with no modifier', () => {
    expect(isSidebarToggle(key(), false)).toBe(false);
  });

  it('ignores Cmd+Shift+B, which is the browser bookmarks bar', () => {
    expect(isSidebarToggle(key({ metaKey: true, shiftKey: true }), true)).toBe(false);
  });

  it('ignores Alt/Option combinations', () => {
    expect(isSidebarToggle(key({ metaKey: true, altKey: true }), true)).toBe(false);
  });

  it('still fires with Caps Lock on', () => {
    expect(isSidebarToggle(key({ key: 'B', metaKey: true }), true)).toBe(true);
  });

  it('ignores other keys', () => {
    expect(isSidebarToggle(key({ key: 'k', metaKey: true }), true)).toBe(false);
  });

  // Ctrl+B is "back one character" on macOS, but it is the only binding
  // Windows and Linux have — and the composer is where focus lives.
  it('yields Ctrl+B to text fields on macOS only', () => {
    expect(isSidebarToggle(key({ ctrlKey: true, target: textarea }), true)).toBe(false);
    expect(isSidebarToggle(key({ ctrlKey: true, target: textarea }), false)).toBe(true);
  });

  it('always claims Cmd+B inside text fields', () => {
    expect(isSidebarToggle(key({ metaKey: true, target: textarea }), true)).toBe(true);
  });
});

describe('showsHistory', () => {
  it('covers the conversation surfaces', () => {
    expect(showsHistory('/')).toBe(true);
    expect(showsHistory('/chat/abc-123')).toBe(true);
    expect(showsHistory('/dashboard')).toBe(true);
  });

  it('covers every signed-in page with the app header', () => {
    expect(showsHistory('/workflows')).toBe(true);
    expect(showsHistory('/workflows/abc')).toBe(true);
    expect(showsHistory('/double-agent')).toBe(true);
    expect(showsHistory('/settings')).toBe(true);
    expect(showsHistory('/settings/admin/users')).toBe(true);
    expect(showsHistory('/usage')).toBe(true);
    expect(showsHistory('/usage/reliability')).toBe(true);
  });

  it('covers unknown routes, so a 404 keeps the panel', () => {
    expect(showsHistory('/no-such-page')).toBe(true);
    expect(showsHistory('/workflows/abc/session-1/nope')).toBe(true);
  });

  it('covers the pages with a side panel of their own, as its rail', () => {
    expect(showsHistory('/workflows/abc/session-1')).toBe(true);
    expect(showsHistory('/dashboard/abc-123')).toBe(true);
  });

  it('leaves pages without the app header alone', () => {
    expect(showsHistory('/login')).toBe(false);
    expect(showsHistory('/marketing')).toBe(false);
    expect(showsHistory('/share/abc')).toBe(false);
    expect(showsHistory('/dashboard/share/abc')).toBe(false);
  });
});

describe('startsAsRail', () => {
  it('is the pages with a side panel of their own', () => {
    expect(startsAsRail('/dashboard/abc-123')).toBe(true);
    expect(startsAsRail('/dashboard/abc-123/')).toBe(true);
    expect(startsAsRail('/workflows/abc/session-1')).toBe(true);
  });

  it('is not their lists, the app intro page, or anything else', () => {
    expect(startsAsRail('/dashboard')).toBe(false);
    expect(startsAsRail('/workflows')).toBe(false);
    expect(startsAsRail('/workflows/abc')).toBe(false);
    expect(startsAsRail('/workflows/abc/session-1/nope')).toBe(false);
    expect(startsAsRail('/')).toBe(false);
    expect(startsAsRail('/chat/abc')).toBe(false);
  });
});
