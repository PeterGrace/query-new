import { describe, it, expect } from 'vitest';
import { toPublicDeckDTO } from './public-dto';

const deck = {
  id: 'd1', userId: 'u1', sessionId: 's1', sourceSessionId: 's0', sourceSnapshot: { x: 1 },
  title: 'T', subtitle: 'S', theme: null, visibility: 'org',
  thumbnail: 'data:...', activeVersionId: 'v1', certifiedBy: 'u9',
};
const slides = [{
  id: 'sl1', deckId: 'd1', sortOrder: 0, type: 'title',
  config: { schema_version: 1, type: 'title', headline: 'H' },
  kicker: 'K', speakerNotes: 'secret notes', sourceLabel: 'PROD.X', query: 'select 1', assetId: null,
  createdAt: new Date(0),
}];
const assets = [
  { id: 'a-used', deckId: 'd1', mediaType: 'image/png', data: 'd', caption: null, altText: null, sourceNote: null },
  { id: 'a-orphan', deckId: 'd1', mediaType: 'image/png', data: 'LEAK', caption: null, altText: null, sourceNote: null },
];

describe('toPublicDeckDTO', () => {
  const dto = toPublicDeckDTO(deck as never, slides as never, assets as never) as unknown as Record<string, unknown>;
  const slide = (dto.slides as Record<string, unknown>[])[0];

  it('includes only whitelisted deck fields', () => {
    expect(Object.keys(dto).sort()).toEqual(['assets', 'slides', 'subtitle', 'theme', 'title']);
  });
  it('never leaks session/source ids', () => {
    for (const k of ['userId', 'sessionId', 'sourceSessionId', 'sourceSnapshot', 'certifiedBy', 'activeVersionId', 'thumbnail', 'user_id', 'session_id']) {
      expect(k in dto).toBe(false);
    }
  });
  it('uses snake_case slide fields and omits notes/query', () => {
    expect('speaker_notes' in slide).toBe(false);
    expect('query' in slide).toBe(false);
    expect(slide.source_label).toBe('PROD.X');
    expect(slide.sort_order).toBe(0);
  });
  it('drops assets not referenced by any slide (no orphan leak)', () => {
    const ids = (dto.assets as Record<string, unknown>[]).map((a) => a.id);
    expect(ids).not.toContain('a-orphan');
  });
});
