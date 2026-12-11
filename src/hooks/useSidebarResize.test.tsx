// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from '@/lib/sidebar';

/**
 * The history panel's resize handle: a drag commits its width once, on release;
 * a click without a drag commits nothing (so the width cookie isn't rewritten);
 * the keys step and jump to the bounds.
 */

const { useSidebarResize } = await import('./useSidebarResize');

const setWidth = vi.fn();

function Panel({ width }: { width: number }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const { handleProps } = useSidebarResize({ panelRef, width, setWidth });
  return (
    <div ref={panelRef} id="chat-history">
      <div {...handleProps} />
    </div>
  );
}

beforeEach(() => {
  setWidth.mockClear();
  HTMLElement.prototype.setPointerCapture = () => {};
});

afterEach(cleanup);

const handle = () => screen.getByRole('separator', { name: 'Resize history' });
// jsdom has no PointerEvent: fireEvent.pointer* would drop button and clientX.
const pointer = (type: string, init: MouseEventInit = {}) =>
  act(() => {
    handle().dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, ...init }));
  });

describe('useSidebarResize', () => {
  it('ties the handle to the panel it resizes', () => {
    render(<Panel width={288} />);
    expect(handle().getAttribute('aria-controls')).toBe('chat-history');
  });

  it('commits a drag once, on release', () => {
    render(<Panel width={288} />);
    pointer('pointerdown');
    pointer('pointermove', { clientX: 340 });
    pointer('pointermove', { clientX: 360 });
    expect(setWidth).not.toHaveBeenCalled();
    pointer('pointerup');
    expect(setWidth).toHaveBeenCalledExactlyOnceWith(360, true);
  });

  it('commits nothing for a click without a drag', () => {
    render(<Panel width={288} />);
    pointer('pointerdown');
    expect(handle().hasAttribute('data-resizing')).toBe(true);
    pointer('pointerup');
    expect(handle().hasAttribute('data-resizing')).toBe(false);
    expect(setWidth).not.toHaveBeenCalled();
  });

  it('steps with the arrows (more with Shift) and jumps to the bounds with Home and End', () => {
    render(<Panel width={288} />);
    fireEvent.keyDown(handle(), { key: 'ArrowRight' });
    fireEvent.keyDown(handle(), { key: 'ArrowLeft', shiftKey: true });
    fireEvent.keyDown(handle(), { key: 'Home' });
    fireEvent.keyDown(handle(), { key: 'End' });
    expect(setWidth.mock.calls).toEqual([
      [304, true],
      [240, true],
      [SIDEBAR_MIN_WIDTH, true],
      [SIDEBAR_MAX_WIDTH, true],
    ]);
  });
});
