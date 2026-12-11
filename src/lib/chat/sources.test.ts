import { describe, expect, it } from 'vitest';
import type { OrgConnectionInfo } from '@/hooks/useOrgConnections';
import { connectionIdsToSend, shownPicks, sourcesPickable } from './sources';

const FINANCE: OrgConnectionInfo = { id: 'finance', label: 'Finance', type: 'snowflake', engine: 'Snowflake' };
const APP_DB: OrgConnectionInfo = { id: 'app_db', label: 'App database', type: 'postgres', engine: 'PostgreSQL' };

describe('sourcesPickable', () => {
  it('is true only with two or more enabled connections', () => {
    expect(sourcesPickable(null)).toBe(false);
    expect(sourcesPickable([])).toBe(false);
    expect(sourcesPickable([FINANCE])).toBe(false);
    expect(sourcesPickable([FINANCE, APP_DB])).toBe(true);
  });
});

describe('shownPicks', () => {
  it('keeps the picks that are listed connections, in pick order', () => {
    expect(shownPicks(['app_db', 'gone', 'finance'], [FINANCE, APP_DB])).toEqual(['app_db', 'finance']);
  });
});

describe('connectionIdsToSend', () => {
  it('sends nothing with none picked', () => {
    expect(connectionIdsToSend([], [FINANCE, APP_DB])).toBeUndefined();
    expect(connectionIdsToSend([], null)).toBeUndefined();
  });

  it('sends the picks that are enabled connections', () => {
    expect(connectionIdsToSend(['app_db'], [FINANCE, APP_DB])).toEqual(['app_db']);
    expect(connectionIdsToSend(['app_db', 'gone'], [FINANCE, APP_DB])).toEqual(['app_db']);
  });

  it('sends nothing when no pick is an enabled connection any more: the picker shows Auto', () => {
    expect(connectionIdsToSend(['gone'], [FINANCE, APP_DB])).toBeUndefined();
  });

  it('sends nothing in an org with one connection, where there is no picker', () => {
    expect(connectionIdsToSend(['finance'], [FINANCE])).toBeUndefined();
  });

  it("sends the picks as they are when the list can't be read, so the run is never widened", () => {
    expect(connectionIdsToSend(['app_db'], null)).toEqual(['app_db']);
  });
});
