import { describe, expect, it } from 'vitest';
import { settingsHref } from './tabs';

describe('settingsHref', () => {
  it('leaves the first tab off the URL', () => {
    expect(settingsHref('account')).toBe('/settings');
  });

  it('names any other tab in ?tab=', () => {
    expect(settingsHref('data')).toBe('/settings?tab=data');
  });
});
