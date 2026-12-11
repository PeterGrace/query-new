import { describe, expect, it } from 'vitest';
import { isDataBlockKind, isReadablePayload } from './payload';

const CHART = { type: 'bar', data: [{ m: 'Jan', n: 1 }], xAxis: 'm', yAxis: 'n', title: 'ARR' };
const TILE = { label: 'ARR', value: '$1.2M', delta: { value: 12, unit: 'percent', label: 'vs Sep' }, sparkline: [1, 2] };
const STORY_TABLE = { columns: [{ key: 'm', label: 'Month' }, { key: 'n', format: 'number', bar: true }], rows: [{ m: 'Jan', n: 1 }] };

describe('data block payloads', () => {
  it('knows the three kinds', () => {
    expect(['chart', 'story', 'table'].every(isDataBlockKind)).toBe(true);
    expect(isDataBlockKind('kpis')).toBe(false);
  });

  it('accepts each kind as it is drawn, and null', () => {
    expect(isReadablePayload('chart', CHART)).toBe(true);
    expect(isReadablePayload('chart', { ...CHART, type: 'sankey', sankey: { sourceKey: 'a', targetKey: 'b', valueKey: 'n' } })).toBe(true);
    expect(isReadablePayload('table', { columns: ['m'], rows: [{ m: 'Jan' }], rowCount: 1, truncated: true })).toBe(true);
    expect(isReadablePayload('story', { kind: 'kpis', title: 'Q3', tiles: [TILE] })).toBe(true);
    expect(isReadablePayload('story', { kind: 'table', table: STORY_TABLE, caption: 'c' })).toBe(true);
    expect(isReadablePayload('story', { kind: 'callout', tone: 'caveat', body: 'b' })).toBe(true);
    expect(isReadablePayload('story', { kind: 'slide', headline: 'h', visual: { type: 'chart', chart: CHART }, notes: ['n'] })).toBe(true);
    expect(isReadablePayload('story', { kind: 'slide', headline: 'h', visual: { type: 'table', table: STORY_TABLE }, notes: [], source: null })).toBe(true);
    for (const kind of ['chart', 'story', 'table']) expect(isReadablePayload(kind, null)).toBe(true);
  });

  it('accepts a chart with series, null fields included, and refuses a malformed list', () => {
    const series = [{ key: 'n', type: 'line', axis: 'right' }, { key: 'm', type: null, axis: null }];
    expect(isReadablePayload('chart', { ...CHART, series })).toBe(true);
    expect(isReadablePayload('chart', { ...CHART, series: null })).toBe(true);
    expect(isReadablePayload('story', { kind: 'slide', headline: 'h', visual: { type: 'chart', chart: { ...CHART, series } }, notes: [] })).toBe(true);
    expect(isReadablePayload('chart', { ...CHART, series: [{ key: 'n', axis: 'top' }] })).toBe(false);
    expect(isReadablePayload('chart', { ...CHART, series: 'n' })).toBe(false);
  });

  it('refuses payloads a renderer or serializer would throw on', () => {
    expect(isReadablePayload('story', { kind: 'kpis' })).toBe(false);
    expect(isReadablePayload('story', { kind: 'callout', tone: 'loud', body: 'b' })).toBe(false);
    expect(isReadablePayload('story', { kind: 'kpis', tiles: [{ label: { a: 1 }, value: 1 }] })).toBe(false);
    expect(isReadablePayload('story', { kind: 'slide', headline: 'h', visual: { type: 'kpis' }, notes: [] })).toBe(false);
    expect(isReadablePayload('story', { kind: 'other' })).toBe(false);
    expect(isReadablePayload('story', CHART)).toBe(false);
    expect(isReadablePayload('chart', { ...CHART, data: undefined })).toBe(false);
    expect(isReadablePayload('chart', { ...CHART, type: 'donut' })).toBe(false);
    expect(isReadablePayload('table', { columns: ['m'], rows: [] })).toBe(false);
    expect(isReadablePayload('table', 'rows')).toBe(false);
    expect(isReadablePayload('kpis', null)).toBe(false);
  });
});
