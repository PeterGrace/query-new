// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FontManager } from './FontManager';

vi.mock('@/hooks/useCustomFonts', () => ({
  useCustomFonts: () => ({
    fonts: [],
    families: [],
    selection: { body: null, heading: null },
    setSlot: vi.fn(),
    loading: false,
    refresh: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('FontManager', () => {
  it('hides the upload input from keyboard focus and still opens it', () => {
    const { container } = render(<FontManager />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(input.className).toContain('hidden');
    expect(input.className).not.toContain('sr-only');
    expect(input.parentElement!.className).not.toContain('relative');
    const click = vi.spyOn(input, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Upload font files' }));
    expect(click).toHaveBeenCalledOnce();
  });
});
