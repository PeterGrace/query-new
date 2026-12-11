import { describe, it, expect } from 'vitest';
import type { PushDownRole } from './registry';
import { bindToolArgs } from './bind-args';

describe('bindToolArgs', () => {
  it('returns a copy of the static args when there are no bindings', () => {
    const staticArgs = { limit: 50 };
    const out = bindToolArgs(staticArgs, undefined, undefined, {});
    expect(out).toEqual({ limit: 50 });
    expect(out).not.toBe(staticArgs);
  });

  it('assigns a bound filter value onto the args', () => {
    const out = bindToolArgs(
      {},
      { date_from: 'start' },
      { date_from: 'scalar' },
      { start: '2026-01-01' },
    );
    expect(out).toEqual({ date_from: '2026-01-01' });
  });

  it('skips bindings whose filter value is unset', () => {
    const bindings = { date_from: 'start' };
    const pushDown: Record<string, PushDownRole> = { date_from: 'scalar' };
    for (const unset of [undefined, null, '', 'ALL', []]) {
      const out = bindToolArgs({ date_from: 'default' }, bindings, pushDown, { start: unset });
      // Static value is preserved; the unset filter does not overwrite it.
      expect(out).toEqual({ date_from: 'default' });
    }
  });

  it('coerces csv role by joining arrays', () => {
    const out = bindToolArgs(
      {},
      { statuses: 'status' },
      { statuses: 'csv' },
      { status: ['open', 'closed'] },
    );
    expect(out).toEqual({ statuses: 'open,closed' });
  });

  it('coerces array role by wrapping a scalar', () => {
    const out = bindToolArgs(
      {},
      { statuses: 'status' },
      { statuses: 'array' },
      { status: 'open' },
    );
    expect(out).toEqual({ statuses: ['open'] });
  });

  it('leaves an array untouched for the array role', () => {
    const out = bindToolArgs(
      {},
      { statuses: 'status' },
      { statuses: 'array' },
      { status: ['open', 'closed'] },
    );
    expect(out).toEqual({ statuses: ['open', 'closed'] });
  });

  it('defaults to scalar role when no push-down entry exists', () => {
    const out = bindToolArgs({}, { foo: 'bar' }, undefined, { bar: 42 });
    expect(out).toEqual({ foo: 42 });
  });

  it('overrides a static arg of the same name with the bound value', () => {
    const out = bindToolArgs(
      { date_from: 'static-default' },
      { date_from: 'start' },
      { date_from: 'scalar' },
      { start: '2026-02-02' },
    );
    expect(out).toEqual({ date_from: '2026-02-02' });
  });

  it('applies multiple bindings independently', () => {
    const out = bindToolArgs(
      { keep: true },
      { date_from: 'start', date_to: 'end' },
      { date_from: 'scalar', date_to: 'scalar' },
      { start: '2026-01-01', end: '2026-02-01' },
    );
    expect(out).toEqual({ keep: true, date_from: '2026-01-01', date_to: '2026-02-01' });
  });
});
