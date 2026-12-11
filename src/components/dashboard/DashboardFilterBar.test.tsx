// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DashboardFilterDefinition } from '@/types';
import { DashboardFilterBar } from './DashboardFilterBar';

const FILTERS = [
  { id: 'f1', label: 'Region', type: 'select', param_name: 'region', default_value: 'EU', possible_values: ['EU', 'US'] },
  { id: 'f2', label: 'Since', type: 'date_range', param_name: 'since', default_value: '2026-01-01' },
] as unknown as DashboardFilterDefinition[];

afterEach(cleanup);

describe('DashboardFilterBar', () => {
  it('reports a change', () => {
    const onChange = vi.fn();
    render(<DashboardFilterBar filters={FILTERS} values={{ region: 'EU' }} onChange={onChange} loading={false} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'US' } });
    expect(onChange).toHaveBeenCalledWith({ region: 'US' });
  });

  it('disables every control, and reports nothing, when the viewer cannot refresh', () => {
    const onChange = vi.fn();
    const { container } = render(
      <DashboardFilterBar filters={FILTERS} values={{ region: 'EU' }} onChange={onChange} loading={false} disabled />,
    );
    const controls = container.querySelectorAll<HTMLSelectElement | HTMLInputElement>('select, input');
    expect(controls).toHaveLength(2);
    controls.forEach((c) => expect(c.disabled).toBe(true));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'US' } });
    expect(onChange).not.toHaveBeenCalled();
  });
});
