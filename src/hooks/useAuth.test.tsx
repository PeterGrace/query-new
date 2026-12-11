// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FONT_CSS_STORAGE_KEY, FONT_SELECTION_STORAGE_KEY } from '@/lib/fonts/css';
import { InputArea } from '@/components/chat/InputArea';
import { useAuth } from './useAuth';

const { nextAuthSignOut } = vi.hoisted(() => ({ nextAuthSignOut: vi.fn() }));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
  signOut: nextAuthSignOut,
}));
vi.mock('@/lib/ghost-typer/autocomplete', () => ({
  CompiledAutocomplete: { load: async () => ({ suggest: () => ({ ghost: '', prob: 1, steps: [] }) }) },
}));
vi.mock('@/hooks/useModelMode', () => ({
  useModelMode: () => ({ model: 'default', setModel: vi.fn(), available: ['default'] }),
}));
vi.mock('@/hooks/useSpeechInput', () => ({
  useSpeechInput: () => ({ isRecording: false, interimTranscript: '', toggleRecording: vi.fn(), browserSupportsSpeechRecognition: false }),
}));

beforeEach(() => {
  localStorage.clear();
  nextAuthSignOut.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('location', { href: 'http://localhost/' });
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('signOut browser state', () => {
  it("does not restore or auto-send the previous account's queued prompt after sign-out", async () => {
    localStorage.setItem('queued-prompt', 'DUMMY-A-question');
    localStorage.setItem(FONT_CSS_STORAGE_KEY, 'org A stylesheet');
    localStorage.setItem(FONT_SELECTION_STORAGE_KEY, 'org A font');
    localStorage.setItem('theme', 'dark');
    let atSignOut: Array<string | null> = [];
    nextAuthSignOut.mockImplementation(async () => {
      atSignOut = ['queued-prompt', FONT_CSS_STORAGE_KEY, FONT_SELECTION_STORAGE_KEY, 'theme'].map((key) => localStorage.getItem(key));
    });
    const auth = renderHook(() => useAuth());
    await act(() => auth.result.current.signOut());
    const afterSignOut = localStorage.getItem('queued-prompt');
    auth.unmount();

    const onSend = vi.fn();
    const view = render(<InputArea onSend={onSend} isLoading={false} />);
    const restored = screen.queryByText('DUMMY-A-question');
    view.rerender(<InputArea onSend={onSend} isLoading={true} />);
    view.rerender(<InputArea onSend={onSend} isLoading={false} />);

    expect({ atSignOut, afterSignOut, restored: restored?.textContent ?? null, sent: onSend.mock.calls }).toEqual({
      atSignOut: [null, null, null, 'dark'], afterSignOut: null, restored: null, sent: [],
    });
    expect(nextAuthSignOut).toHaveBeenCalledExactlyOnceWith({ redirect: false });
    expect(window.location.href).toBe('/login');
  });

  it('still signs out and navigates when storage is unavailable', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const auth = renderHook(() => useAuth());
    await act(() => auth.result.current.signOut());
    expect(nextAuthSignOut).toHaveBeenCalledExactlyOnceWith({ redirect: false });
    expect(window.location.href).toBe('/login');
  });
});
