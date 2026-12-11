// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { InputArea } from './InputArea';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/hooks/useModelMode', () => ({
  useModelMode: () => ({ model: 'default', setModel: vi.fn(), available: ['default'] }),
}));
vi.mock('@/hooks/useSpeechInput', () => ({
  useSpeechInput: () => ({
    isRecording: false,
    interimTranscript: '',
    toggleRecording: vi.fn(),
    browserSupportsSpeechRecognition: false,
  }),
}));

describe('InputArea message length', () => {
  beforeEach(() => {
    window.matchMedia ??= ((query: string) => ({ matches: false, media: query })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    cleanup();
    vi.mocked(toast.error).mockClear();
  });

  it('keeps an oversized message in the composer instead of sending it', () => {
    const onSend = vi.fn();
    render(<InputArea onSend={onSend} />);
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    const text = 'x'.repeat(100_001);
    fireEvent.change(textarea, { target: { value: text } });

    fireEvent.keyDown(textarea, { key: 'Enter' });

    expect(onSend).not.toHaveBeenCalled();
    expect(textarea.value).toBe(text);
    expect(toast.error).toHaveBeenCalledOnce();
  });

  it('sends a message at the limit', () => {
    const onSend = vi.fn();
    render(<InputArea onSend={onSend} />);
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'x'.repeat(100_000) } });

    fireEvent.keyDown(textarea, { key: 'Enter' });

    expect(onSend).toHaveBeenCalledOnce();
    expect(textarea.value).toBe('');
  });
});
