// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TypedConfirmDelete } from './TypedConfirmDelete';

afterEach(cleanup);

describe('TypedConfirmDelete', () => {
  it('stays disabled until the exact value is typed, then confirms with it', async () => {
    const onConfirm = vi.fn(async () => {});
    render(<TypedConfirmDelete expected="acme" what="the slug" buttonLabel="Delete organization" onConfirm={onConfirm} />);
    const button = screen.getByRole('button', { name: 'Delete organization' });
    const input = screen.getByLabelText(/Type the slug/);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'acm' } });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: ' acme ' } });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('acme'));
  });

  it("keeps a refusal on screen and lets them try again", async () => {
    const onConfirm = vi.fn(async () => {
      throw new Error("You're the only owner of Acme.");
    });
    render(<TypedConfirmDelete expected="ann@acme.com" what="your email" buttonLabel="Delete my account" onConfirm={onConfirm} />);
    fireEvent.change(screen.getByLabelText(/Type your email/), { target: { value: 'ann@acme.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    expect((await screen.findByRole('alert')).textContent).toBe("You're the only owner of Acme.");
    expect((screen.getByRole('button', { name: 'Delete my account' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
