import { describe, expect, it } from 'vitest';
import { isAppPath, notificationLink } from './link';

describe('isAppPath', () => {
  it('accepts a path inside the app', () => {
    expect(isAppPath('/dashboard/d1?tab=x')).toBe(true);
  });

  it('rejects an absolute URL', () => {
    expect(isAppPath('https://evil.example/x')).toBe(false);
  });

  it('rejects a protocol-relative link', () => {
    expect(isAppPath('//evil.example/x')).toBe(false);
  });

  it('rejects a backslash link that browsers resolve to another host', () => {
    expect(isAppPath('/\\evil.example/x')).toBe(false);
  });

  it('rejects a link that becomes protocol-relative once tabs and newlines are dropped', () => {
    expect(isAppPath('/\t/evil.example/x')).toBe(false);
  });

  it('rejects a missing link', () => {
    expect(isAppPath(null)).toBe(false);
  });
});

describe('notificationLink', () => {
  it("keeps a notification's stored app path", () => {
    expect(notificationLink({ link: '/chat/s1', scheduledQueryId: null })).toBe('/chat/s1');
  });

  it("links a scheduled-query notification to that query's run history", () => {
    expect(notificationLink({ link: null, scheduledQueryId: 'q 1' })).toBe('/settings/scheduled-queries?history=q%201');
  });

  it('drops a stored link that leaves the app', () => {
    expect(notificationLink({ link: '//evil.example/x', scheduledQueryId: null })).toBeNull();
  });

  it('falls back to the run history when the stored link leaves the app', () => {
    expect(notificationLink({ link: 'https://evil.example', scheduledQueryId: 'q1' })).toBe('/settings/scheduled-queries?history=q1');
  });
});
