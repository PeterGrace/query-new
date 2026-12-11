/**
 * postMessage protocol between the host page and a workflow app running in a
 * WebContainer preview iframe. The app side lives in
 * webcontainer-template/src/qn/bridge.ts — keep the two in step.
 *
 * Trust model: the iframe is untrusted (LLM-authored code on a foreign
 * origin). The host accepts messages only from that iframe's window and
 * origin, validates every field, and exposes exactly three capabilities:
 * run a *saved* query, ask the workflow's agent, and cosmetic UI (toast,
 * open chat). No cookies, tokens, or raw SQL ever cross the boundary.
 */

import { safeThemeVars, type Branding } from '@/lib/org-config/branding';
import { isValidAppThumbnail } from './thumbnail';

export type AppToHostMessage =
  | { qn: 1; kind: 'hello' }
  | { qn: 1; kind: 'query'; id: string; name: string; params: Record<string, unknown> }
  | { qn: 1; kind: 'ask'; id: string; question: string }
  | { qn: 1; kind: 'toast'; message: string; tone: 'info' | 'success' | 'error' }
  | { qn: 1; kind: 'open-chat'; question: string }
  /** The app's verdict after a build: every file compiles and nothing threw. */
  | { qn: 1; kind: 'health'; ok: boolean; error: string }
  /** A JPEG/PNG of the app for the Apps list (sent only when the host asked). */
  | { qn: 1; kind: 'thumbnail'; dataUrl: string };

/** Theme overrides by custom-property name without "--", e.g. { light: { primary: '#0B5FFF' } }. */
export interface AppThemeTokens {
  light: Record<string, string>;
  dark: Record<string, string>;
}

export interface HostContextPayload {
  theme: 'light' | 'dark' | 'vibe';
  /** The org's theme overrides (appThemeTokens); empty = the template's own theme. */
  tokens: AppThemeTokens;
  user: { email: string; name: string } | null;
  workflow: { id: string; name: string; description: string | null } | null;
  queries: Record<string, { description?: string; params?: Record<string, { type: string; default?: unknown }>; columns?: string[] }>;
}

export type HostToAppMessage =
  | { qn: 1; kind: 'context'; context: HostContextPayload }
  | { qn: 1; kind: 'result'; id: string; ok: true; data: unknown }
  | { qn: 1; kind: 'result'; id: string; ok: false; error: string }
  | { qn: 1; kind: 'delta'; id: string; text: string }
  | { qn: 1; kind: 'status'; id: string; status: string }
  /** Build state; `active: false` asks the app to health-check `files`. */
  | { qn: 1; kind: 'build'; active: boolean; files: string[]; thumbnail?: boolean };

/**
 * The org's theme (`branding.theme`) as the app receives it: only the names
 * and values the schema accepts, re-checked like the host's own <style>
 * element, and only literal values. A var() points at a host property the app
 * doesn't define (or defines differently), so it would compute to nothing there
 * instead of falling back to theme.css. The app applies the ones its kit has
 * tokens for (theme.css).
 */
export function appThemeTokens(theme: Branding['theme']): AppThemeTokens {
  return { light: literalThemeVars(theme.light), dark: literalThemeVars(theme.dark) };
}

const literalThemeVars = (vars: Record<string, string>) =>
  Object.fromEntries(Object.entries(safeThemeVars(vars)).filter(([, value]) => !/\bvar\(/i.test(value)));

const ID = /^[a-z0-9]{1,64}$/i;

/** Parses an untrusted message from the app iframe. Returns null if malformed. */
export function parseAppMessage(data: unknown): AppToHostMessage | null {
  if (!data || typeof data !== 'object') return null;
  const m = data as Record<string, unknown>;
  if (m.qn !== 1 || typeof m.kind !== 'string') return null;
  switch (m.kind) {
    case 'hello':
      return { qn: 1, kind: 'hello' };
    case 'query': {
      if (typeof m.id !== 'string' || !ID.test(m.id)) return null;
      if (typeof m.name !== 'string' || m.name.length > 64) return null;
      const params = m.params && typeof m.params === 'object' && !Array.isArray(m.params) ? (m.params as Record<string, unknown>) : {};
      return { qn: 1, kind: 'query', id: m.id, name: m.name, params };
    }
    case 'ask': {
      if (typeof m.id !== 'string' || !ID.test(m.id)) return null;
      if (typeof m.question !== 'string' || !m.question.trim()) return null;
      return { qn: 1, kind: 'ask', id: m.id, question: m.question.slice(0, 8000) };
    }
    case 'toast': {
      if (typeof m.message !== 'string') return null;
      const tone = m.tone === 'success' || m.tone === 'error' ? m.tone : 'info';
      return { qn: 1, kind: 'toast', message: m.message.slice(0, 300), tone };
    }
    case 'health':
      return { qn: 1, kind: 'health', ok: m.ok === true, error: typeof m.error === 'string' ? m.error.slice(0, 8000) : '' };
    case 'thumbnail':
      return isValidAppThumbnail(m.dataUrl) ? { qn: 1, kind: 'thumbnail', dataUrl: m.dataUrl } : null;
    case 'open-chat': {
      if (typeof m.question !== 'string' || !m.question.trim()) return null;
      return { qn: 1, kind: 'open-chat', question: m.question.slice(0, 8000) };
    }
    default:
      return null;
  }
}
