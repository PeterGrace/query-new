// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PresenceIndicator, initialsOf } from './PresenceIndicator';

const viewer = (n: number, email = `user${n}@example.com`) => ({ id: `u${n}`, email });

// Radix measures its popper; jsdom has no ResizeObserver.
beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PresenceIndicator', () => {
  it('shows nothing when nobody else is viewing', () => {
    const { container } = render(<PresenceIndicator viewers={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('shows initials and names everyone in its label', () => {
    render(<PresenceIndicator viewers={[viewer(1, 'jane.doe@example.com'), viewer(2, 'bob@example.com')]} />);
    const button = screen.getByRole('button', { name: 'Also viewing: jane.doe@example.com, bob@example.com' });
    expect(within(button).getByText('JD')).toBeTruthy();
    expect(within(button).getByText('BO')).toBeTruthy();
  });

  it('collapses past three avatars into a count (past one below sm)', () => {
    render(<PresenceIndicator viewers={[1, 2, 3, 4, 5].map((n) => viewer(n))} />);
    const button = screen.getByTestId('presence-indicator');
    expect(within(button).getAllByText(/^US$/)).toHaveLength(3);
    expect(within(button).getByText('+2').className).toMatch(/(^| )hidden .*sm:flex/);
    expect(within(button).getByText('+4').className).toContain('sm:hidden');
    // Avatars after the first are desktop-only.
    const avatars = button.querySelectorAll('[data-slot=avatar]');
    expect([...avatars].map((a) => a.classList.contains('hidden'))).toEqual([false, true, true]);
  });

  it('opens the list of names on tap, and closes it on a second tap', async () => {
    render(<PresenceIndicator viewers={[viewer(1), viewer(2)]} />);
    const button = screen.getByTestId('presence-indicator');
    fireEvent.click(button);
    const tip = await screen.findByRole('tooltip');
    expect(tip.textContent).toContain('user1@example.com');
    expect(tip.textContent).toContain('user2@example.com');
    fireEvent.click(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('initialsOf', () => {
  it.each([
    ['jane.doe@x.com', 'JD'],
    ['jane_doe@x.com', 'JD'],
    ['jane@x.com', 'JA'],
    ['j@x.com', 'J'],
    ['@x.com', '?'],
  ])('%s -> %s', (email, initials) => expect(initialsOf(email)).toBe(initials));
});
