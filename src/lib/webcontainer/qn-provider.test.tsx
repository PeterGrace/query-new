// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { QnProvider } from '../../../webcontainer-template/src/qn/ui';

/** A host -> app message, as the bridge receives it from the parent frame. */
function fromHost(data: Record<string, unknown>) {
  window.dispatchEvent(new MessageEvent('message', { data: { qn: 1, ...data }, source: window.parent }));
}

afterEach(() => {
  cleanup();
  document.documentElement.className = '';
  document.documentElement.removeAttribute('style');
});

describe('QnProvider (template)', () => {
  it("applies a context that arrived before it mounted: the host answers 'hello' before React renders", () => {
    fromHost({ kind: 'context', context: { theme: 'dark', tokens: { light: {}, dark: { primary: '#7AA7FF' } }, user: null, workflow: null, queries: {} } });
    render(<QnProvider>app</QnProvider>);
    const root = document.documentElement;
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.style.getPropertyValue('--qn-primary')).toBe('#7AA7FF');
  });

  it('applies later contexts too', () => {
    render(<QnProvider>app</QnProvider>);
    fromHost({ kind: 'context', context: { theme: 'vibe', tokens: { light: {}, dark: {} }, user: null, workflow: null, queries: {} } });
    const root = document.documentElement;
    expect(root.classList.contains('vibe')).toBe(true);
    expect(root.classList.contains('dark')).toBe(false);
    expect(root.style.getPropertyValue('--qn-primary')).toBe('');
  });
});
