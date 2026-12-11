import { describe, expect, it } from 'vitest';
import { isValidAppThumbnail, MAX_APP_THUMBNAIL_LENGTH } from './thumbnail';

describe('isValidAppThumbnail', () => {
  it('accepts raster data URLs', () => {
    expect(isValidAppThumbnail('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toBe(true);
    expect(isValidAppThumbnail('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
  });
  it.each([
    ['data:image/svg+xml;base64,PHN2Zz4='],
    ['data:text/html;base64,PGgxPg=='],
    ['https://example.com/x.png'],
    ['data:image/png;base64,abc<script>'],
    [42],
    [null],
  ])('rejects %j', (v) => {
    expect(isValidAppThumbnail(v)).toBe(false);
  });
  it('rejects oversized images', () => {
    expect(isValidAppThumbnail('data:image/png;base64,' + 'A'.repeat(MAX_APP_THUMBNAIL_LENGTH))).toBe(false);
  });
});
