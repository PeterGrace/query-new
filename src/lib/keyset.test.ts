import { describe, expect, it } from 'vitest';
import { decodeCursor, DEFAULT_PAGE_SIZE, encodeCursor, parseListParams } from './keyset';

const cursor = { createdAt: '2026-11-12T10:11:12.123456Z', id: '0b5c2e9e-6f0e-4f43-9d55-1a2b3c4d5e6f' };

describe('keyset cursors', () => {
  it('round-trips, keeping the microseconds', () => {
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
  });

  it('refuses anything encodeCursor did not make', () => {
    for (const raw of ['', 'garbage', Buffer.from('[1,2]').toString('base64url'), encodeCursor({ ...cursor, id: 'x' }), encodeCursor({ ...cursor, createdAt: "now'); --" }), encodeCursor({ ...cursor, createdAt: '2026-11-12 10:11:12.123456+00' })]) {
      expect(decodeCursor(raw), raw).toBeNull();
    }
  });
});

describe('parseListParams', () => {
  it('defaults the page size and reads dates', () => {
    expect(parseListParams(new URLSearchParams())).toEqual({ limit: DEFAULT_PAGE_SIZE, cursor: null });
    expect(parseListParams(new URLSearchParams('from=2026-11-01&to=2026-11-02T00:00:00Z'))).toMatchObject({
      from: new Date('2026-11-01'),
      to: new Date('2026-11-02T00:00:00Z'),
    });
  });

  it('refuses a bad limit, cursor or date', () => {
    for (const query of ['limit=0', 'limit=1000', 'limit=2.5', 'cursor=nope', 'to=soon', 'from=2026-11-02&to=2026-11-01']) {
      expect(parseListParams(new URLSearchParams(query)), query).toHaveProperty('error');
    }
  });
});
