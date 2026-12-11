// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ConversationNav } from './ConversationNav';
import type { ConversationPosition } from '@/hooks/useAnswerNavigation';

afterEach(cleanup);

const position = (over: Partial<ConversationPosition> = {}): ConversationPosition => ({
  scrollable: true,
  atTop: false,
  atBottom: false,
  hasPrev: true,
  hasNext: true,
  answer: 1,
  section: null,
  ...over,
});
const contents = [
  { number: 1, label: 'Revenue up 4%', sections: ['I. Summary', 'II. Drivers'] },
  { number: 2, label: 'Churn by plan', sections: [] },
];
const handlers = () => ({ onTop: vi.fn(), onPrev: vi.fn(), onNext: vi.fn(), onBottom: vi.fn(), onSelect: vi.fn() });
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const off = (name: string) => button(name).getAttribute('aria-disabled') === 'true';

describe('ConversationNav', () => {
  it('offers, in order: top, up a message, the contents, down a message, bottom', () => {
    render(<ConversationNav position={position()} contents={contents} {...handlers()} />);
    const nav = screen.getByRole('group', { name: 'Move through the conversation' });
    expect(within(nav).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Scroll to top',
      'Previous message',
      'Contents',
      'Next message',
      'Scroll to bottom',
    ]);
  });

  it('runs each jump', () => {
    const h = handlers();
    render(<ConversationNav position={position()} contents={contents} {...h} />);
    fireEvent.click(button('Scroll to top'));
    fireEvent.click(button('Previous message'));
    fireEvent.click(button('Next message'));
    fireEvent.click(button('Scroll to bottom'));
    expect([h.onTop, h.onPrev, h.onNext, h.onBottom].map((f) => f.mock.calls.length)).toEqual([1, 1, 1, 1]);
  });

  it('stays, with the jumps that cannot move disabled', () => {
    const { rerender } = render(<ConversationNav position={position({ atTop: true, hasPrev: false })} contents={contents} {...handlers()} />);
    expect([off('Scroll to top'), off('Previous message'), off('Next message')]).toEqual([true, true, false]);

    rerender(<ConversationNav position={position({ atBottom: true, hasNext: false })} contents={contents} {...handlers()} />);
    expect([off('Next message'), off('Scroll to bottom'), off('Previous message')]).toEqual([true, true, false]);

    rerender(<ConversationNav position={position()} contents={[]} {...handlers()} />);
    expect(off('Contents')).toBe(true);
    fireEvent.click(button('Contents'));
    expect(screen.queryByRole('navigation', { name: 'Conversation contents' })).toBeNull();
  });

  it('keeps the keyboard on a jump once it can no longer move, and does nothing', () => {
    const h = handlers();
    const { rerender } = render(<ConversationNav position={position()} contents={contents} {...h} />);
    button('Scroll to top').focus();
    fireEvent.click(button('Scroll to top'));
    // At the top now: the button is disabled but still focusable, so focus stays on it.
    rerender(<ConversationNav position={position({ atTop: true, hasPrev: false })} contents={contents} {...h} />);
    expect(document.activeElement).toBe(button('Scroll to top'));
    fireEvent.click(button('Scroll to top'));
    expect(h.onTop).toHaveBeenCalledOnce();
  });

  it('opens the contents, goes to the title chosen and closes them', () => {
    const h = handlers();
    render(<ConversationNav position={position()} contents={contents} {...h} />);
    fireEvent.click(button('Contents'));
    const list = screen.getByRole('navigation', { name: 'Conversation contents' });
    fireEvent.click(within(list).getByRole('button', { name: 'Churn by plan' }));
    expect(h.onSelect).toHaveBeenCalledWith(2, undefined);
    expect(screen.queryByRole('navigation', { name: 'Conversation contents' })).toBeNull();
  });
});
