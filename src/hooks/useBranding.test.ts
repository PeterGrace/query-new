import { createElement, type ComponentProps, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SessionProvider } from 'next-auth/react';
import { describe, expect, it } from 'vitest';
import { AuthForm } from '@/components/auth/AuthForm';
import { MessageList } from '@/components/chat/MessageList';
import { AppHeader } from '@/components/layout/AppHeader';
import { resolveBranding, type Branding } from '@/lib/org-config/branding';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { BrandingProvider, useBranding } from './useBranding';

// Components read the org's branding from context; the root layout fills it
// from getBranding(). These render real components server-side, as Next does
// for the first paint.

const acme = resolveBranding(
  parseOrgConfigFiles({
    orgYaml: 'org: { displayName: Acme, allowedEmailDomains: [acme.com] }\nbranding: { productName: Acme Insights, logoUrl: "https://cdn.acme.com/logo.svg" }',
  }),
);
const unnamed = resolveBranding(parseOrgConfigFiles({}));
const renamed = resolveBranding(parseOrgConfigFiles({ orgYaml: 'org: { displayName: Acme }\nbranding: { productName: Acme Insights }' }));
const logoOnly = resolveBranding(parseOrgConfigFiles({ orgYaml: 'org: { displayName: Acme }\nbranding: { logoUrl: "https://cdn.acme.com/logo.svg" }' }));

function render(node: ReactElement, branding?: Branding): string {
  // children go in createElement's third argument; the casts drop the required prop from the props object.
  const withSession = createElement(SessionProvider, { session: null } as ComponentProps<typeof SessionProvider>, node);
  return renderToStaticMarkup(
    branding ? createElement(BrandingProvider, { value: branding } as ComponentProps<typeof BrandingProvider>, withSession) : withSession,
  );
}

// The login copy's company comes from the sign-in settings (getAuthSettings().displayName,
// passed by the login page), not from branding: one source with the sign-in policy.
const signIn = (displayName?: string) =>
  createElement(AuthForm, { providers: [{ id: 'google', name: 'Google' }] as never, allowedEmailDomains: [], displayName });
const devSignIn = (displayName?: string) =>
  createElement(AuthForm, { providers: [{ id: 'credentials', name: 'Dev' }] as never, allowedEmailDomains: [], displayName });
const emptyChat = () => createElement(MessageList, { messages: [] });
const header = () => createElement(AppHeader, { hideNav: true });

describe('useBranding', () => {
  it("defaults to today's values outside a provider", () => {
    function Probe() {
      return useBranding().productName;
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe('query.new');
  });

  it("renders today's strings with nothing saved (and for a named company)", () => {
    const today = resolveBranding();
    expect(render(signIn('Example Co'), today)).toContain('Sign in with your Example Co account to continue');
    expect(render(devSignIn('Example Co'), today)).toContain('Enter your Example Co email to continue');
    // The Query wordmark, named by the product.
    expect(render(emptyChat(), today)).toMatch(/<h2[^>]*><svg[^>]*role="img" aria-label="query\.new"/);
    expect(render(header(), today)).toMatch(/<a[^>]*><svg[^>]*role="img" aria-label="query\.new"/);
  });

  it('renders the configured name, company and logo', () => {
    expect(render(signIn('Acme'), acme)).toContain('Sign in with your Acme account to continue');
    expect(render(devSignIn('Acme'), acme)).toContain('Enter your Acme email to continue');
    // Branding alone doesn't name the company on the login page.
    expect(render(signIn(), acme)).toContain('Sign in with your work account to continue');
    expect(render(emptyChat(), acme)).toMatch(/<h2[^>]*>Acme Insights<\/h2>/);
    const html = render(header(), acme);
    expect(html).toContain('<img src="https://cdn.acme.com/logo.svg" alt="Acme Insights"');
    expect(render(createElement(AppHeader, { hideNav: true, title: 'Usage' }), acme)).toMatch(/>Usage<\/a>/);
  });

  it('draws a renamed product without a logo with the Query wordmark, named by the product', () => {
    expect(render(emptyChat(), renamed)).toMatch(/<h2[^>]*><svg[^>]*role="img" aria-label="Acme Insights"/);
    expect(render(header(), renamed)).toMatch(/<a[^>]*><svg[^>]*role="img" aria-label="Acme Insights"/);
  });

  it("shows an org's logo, not the Query wordmark, when only the logo is set", () => {
    expect(logoOnly.productName).toBe('query.new');
    expect(render(header(), logoOnly)).toContain('<img src="https://cdn.acme.com/logo.svg" alt="query.new"');
    expect(render(emptyChat(), logoOnly)).toMatch(/<h2[^>]*>query\.new<\/h2>/);
  });

  it('names no company when the saved config has none', () => {
    const html = render(signIn(), unnamed) + render(devSignIn(), unnamed);
    expect(html).toContain('Sign in with your work account to continue');
    expect(html).toContain('Enter your work email to continue');
    expect(html).not.toMatch(/acme/i);
  });
});
