// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SegmentedTabs } from './SegmentedTabs';

afterEach(cleanup);

describe('SegmentedTabs', () => {
  it('keeps every tab available in a horizontally scrollable strip without scrollbars', () => {
    const onChange = vi.fn();
    const { container } = render(
      <SegmentedTabs
        value="preview"
        onChange={onChange}
        items={[
          { id: 'preview', label: 'Preview' },
          { id: 'code', label: 'Code' },
          { id: 'data', label: 'Data' },
          { id: 'console', label: 'Console', badge: 2 },
        ]}
      />,
    );
    const strip = container.firstChild as HTMLElement;
    expect(strip.className).toContain('max-w-full');
    expect(strip.className).toContain('overflow-x-auto');
    expect(strip.className).toContain('overflow-y-hidden');
    expect(strip.className).toContain('scrollbar-none');
    expect(screen.getAllByRole('button').every((button) => button.className.includes('shrink-0'))).toBe(true);
    expect(screen.getAllByRole('button').every((button) => button.className.includes('focus-visible:ring-inset'))).toBe(true);
    expect(screen.getAllByRole('button').every((button) => button.className.includes('focus-visible:ring-offset-0'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Console 2' }));
    expect(onChange).toHaveBeenCalledWith('console');
  });

  it('keeps the track inset beside a first or last segment scrolled in by keyboard focus', () => {
    const { container } = render(<SegmentedTabs value="preview" onChange={() => {}} items={[{ id: 'preview', label: 'Preview' }, { id: 'code', label: 'Code' }]} />);
    const classes = (container.firstChild as HTMLElement).className.split(/\s+/);
    // scrollIntoView aligns to the scrollport edge; scroll padding matching p-[3px] keeps the inset.
    expect(classes).toContain('p-[3px]');
    // Keyboard only: on a click the padding scrolls the button out from under the pointer and the click misses it.
    expect(classes).toContain('has-focus-visible:scroll-px-[3px]');
    expect(classes).not.toContain('scroll-px-[3px]');
  });

  it('scrolls a focused segment fully into the strip', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      render(<SegmentedTabs value="preview" onChange={() => {}} items={[{ id: 'preview', label: 'Preview' }, { id: 'code', label: 'Code' }]} />);
      const code = screen.getByRole('button', { name: 'Code' });
      fireEvent.focus(code);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
      expect(scrollIntoView.mock.contexts[0]).toBe(code);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('preserves the selected treatment and titles on icon-only device controls', () => {
    const { rerender } = render(
      <SegmentedTabs value="desktop" onChange={() => {}} items={[{ id: 'desktop', label: '', title: 'Desktop' }, { id: 'mobile', label: '', title: 'Mobile' }]} />,
    );
    expect(screen.getByTitle('Desktop').className).toContain('bg-background');
    rerender(
      <SegmentedTabs value="mobile" onChange={() => {}} items={[{ id: 'desktop', label: '', title: 'Desktop' }, { id: 'mobile', label: '', title: 'Mobile' }]} />,
    );
    expect(screen.getByTitle('Mobile').className).toContain('bg-background');
    expect(screen.getByTitle('Desktop').className).not.toContain('bg-background');
  });
});
