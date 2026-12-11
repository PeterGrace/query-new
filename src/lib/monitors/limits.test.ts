import { describe, expect, it } from 'vitest';
import { monitorsEnabled } from './limits';

describe('monitorsEnabled', () => {
  it('is true only for the exact string "true"', () => {
    expect(monitorsEnabled({ CHAT_MONITORS_ENABLED: 'true' })).toBe(true);
    expect(monitorsEnabled({})).toBe(false);
    expect(monitorsEnabled({ CHAT_MONITORS_ENABLED: '1' })).toBe(false);
    expect(monitorsEnabled({ CHAT_MONITORS_ENABLED: 'TRUE' })).toBe(false);
  });
});
