import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DESKTOP_CAPABILITIES } from '@/lib/mode/capabilities';
import { CapabilitiesProvider, useCapabilities } from './useCapabilities';

function Probe() {
  const caps = useCapabilities();
  return `${caps.mode} ${caps.signInMethods} ${caps.publicSharing}`;
}

describe('useCapabilities', () => {
  it("defaults to server mode, today's behaviour, outside a provider", () => {
    expect(renderToStaticMarkup(createElement(Probe))).toBe('server standard true');
  });

  it('reads the capabilities the root layout passes', () => {
    const tree = createElement(CapabilitiesProvider, { value: DESKTOP_CAPABILITIES } as ComponentProps<typeof CapabilitiesProvider>, createElement(Probe));
    expect(renderToStaticMarkup(tree)).toBe('desktop desktop false');
  });
});
