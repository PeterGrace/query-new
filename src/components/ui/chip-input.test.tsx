// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChipInput } from './chip-input';

/** The chip input: keyboard, paste, commas, removal, and what it announces. */

afterEach(cleanup);

function Harness({ initial = [], splitOnComma, onChange }: { initial?: string[]; splitOnComma?: boolean; onChange?: (v: string[]) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <ChipInput
      label="Tables"
      value={value}
      splitOnComma={splitOnComma}
      onChange={(v) => {
        setValue(v);
        onChange?.(v);
      }}
    />
  );
}

const input = () => screen.getByLabelText('Tables') as HTMLInputElement;
const chips = () => screen.queryAllByRole('listitem').map((li) => li.textContent);

function paste(text: string) {
  fireEvent.paste(input(), { clipboardData: { getData: () => text } });
}

describe('ChipInput', () => {
  it('adds the typed entry with Enter, trimmed, without submitting a form, and skips one already there', () => {
    const submit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={submit}>
        <Harness initial={['A']} />
      </form>,
    );
    fireEvent.change(input(), { target: { value: '  B  ' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(chips()).toEqual(['A', 'B']);
    expect(input().value).toBe('');
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(input(), { target: { value: 'A' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(chips()).toEqual(['A', 'B']);
    // Enter in the empty field adds nothing.
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(chips()).toEqual(['A', 'B']);
  });

  it('ignores Enter and Backspace while an IME is composing', () => {
    render(<Harness initial={['A']} />);
    fireEvent.change(input(), { target: { value: 'にほん' } });
    fireEvent.keyDown(input(), { key: 'Enter', isComposing: true });
    expect(chips()).toEqual(['A']);
    expect(input().value).toBe('にほん');
    fireEvent.change(input(), { target: { value: '' } });
    fireEvent.keyDown(input(), { key: 'Backspace', isComposing: true });
    expect(chips()).toEqual(['A']);
    fireEvent.change(input(), { target: { value: '日本' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(chips()).toEqual(['A', '日本']);
  });

  it('ends an entry at a typed comma', () => {
    render(<Harness />);
    fireEvent.change(input(), { target: { value: 'fact_orders,' } });
    expect(chips()).toEqual(['fact_orders']);
    fireEvent.change(input(), { target: { value: 'x, y' } });
    expect(chips()).toEqual(['fact_orders', 'x', 'y']);
  });

  it('keeps commas in an entry when splitting on them is off', () => {
    const onChange = vi.fn();
    render(<Harness splitOnComma={false} onChange={onChange} />);
    fireEvent.change(input(), { target: { value: 'Acme, Inc.' } });
    expect(chips()).toEqual([]);
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith(['Acme, Inc.']);
    paste('Globex, LLC\nInitech');
    expect(chips()).toEqual(['Acme, Inc.', 'Globex, LLC', 'Initech']);
  });

  it('adds a chip per pasted line (and comma), blank ones skipped; a single plain word pastes as text', () => {
    render(<Harness />);
    paste('one\r\n\ntwo, three\n');
    expect(chips()).toEqual(['one', 'two', 'three']);
    paste('four');
    // Left to the browser: no chip yet.
    expect(chips()).toEqual(['one', 'two', 'three']);
  });

  it('pastes at the caret, over the selection, and says which pasted entries were already listed', () => {
    render(<Harness initial={['A']} />);
    fireEvent.change(input(), { target: { value: 'fact_XX' } });
    input().setSelectionRange(5, 7);
    paste('orders\nA');
    expect(chips()).toEqual(['A', 'fact_orders']);
    expect(screen.getByText('Added fact_orders. A is already listed')).toBeTruthy();
    fireEvent.change(input(), { target: { value: 'x_' } });
    input().setSelectionRange(0, 0);
    paste('B\nC');
    expect(chips()).toEqual(['A', 'fact_orders', 'B', 'Cx_']);
  });

  it('removes the last chip with Backspace in the empty field, and any with its x', () => {
    render(<Harness initial={['A', 'B', 'C']} />);
    fireEvent.change(input(), { target: { value: 'x' } });
    fireEvent.keyDown(input(), { key: 'Backspace' });
    // Not while there is text to delete.
    expect(chips()).toEqual(['A', 'B', 'C']);
    fireEvent.change(input(), { target: { value: '' } });
    fireEvent.keyDown(input(), { key: 'Backspace' });
    expect(chips()).toEqual(['A', 'B']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove A from Tables' }));
    expect(chips()).toEqual(['B']);
    expect(document.activeElement).toBe(input());
    expect(screen.getByText('Removed A')).toBeTruthy();
  });

  it('adds the typed text when the field is left, so a Save click keeps it', () => {
    render(<Harness />);
    fireEvent.change(input(), { target: { value: 'pending' } });
    fireEvent.blur(input());
    expect(chips()).toEqual(['pending']);
    expect(screen.getByText('Added pending')).toBeTruthy();
  });

  it('draws one focus ring, around the whole field, not a second on its text input', () => {
    render(<Harness />);
    expect(input().className).toContain('focus-visible:ring-0');
    expect(input().className).toContain('focus-visible:ring-offset-0');
  });

  it('names its chips list apart from its input', () => {
    render(<Harness initial={['A']} />);
    expect(screen.getByRole('list', { name: 'Tables (entries)' })).toBeTruthy();
    expect(input().tagName).toBe('INPUT');
  });
});
