// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ConversationContents } from './ConversationContents';

afterEach(cleanup);

const entries = [
  { number: 1, label: 'Revenue up 4%', sections: ['I. Summary', 'II. Drivers'] },
  { number: 2, label: 'Churn by plan', sections: ['I. Summary', 'II. Enterprise'] },
];

describe('ConversationContents', () => {
  it('lists every answer, with the sections of the one being read', () => {
    render(<ConversationContents entries={entries} position={{ answer: 2, section: null }} onSelect={vi.fn()} />);
    const nav = screen.getByRole('navigation', { name: 'Conversation contents' });
    expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Revenue up 4%',
      'Churn by plan',
      'I. Summary',
      'II. Enterprise',
    ]);
  });

  it('marks where the reader is: the answer at its opening, then the section', () => {
    const { rerender } = render(<ConversationContents entries={entries} position={{ answer: 1, section: null }} onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Revenue up 4%' }).getAttribute('aria-current')).toBe('location');

    rerender(<ConversationContents entries={entries} position={{ answer: 1, section: 1 }} onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Revenue up 4%' }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByRole('button', { name: 'II. Drivers' }).getAttribute('aria-current')).toBe('location');
  });

  it('goes to the answer or section chosen', () => {
    const onSelect = vi.fn();
    render(<ConversationContents entries={entries} position={{ answer: 1, section: null }} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: 'Churn by plan' }));
    fireEvent.click(screen.getByRole('button', { name: 'II. Drivers' }));
    expect(onSelect.mock.calls).toEqual([[2], [1, 1]]);
  });
});
