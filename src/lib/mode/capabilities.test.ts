import { afterEach, describe, expect, it, vi } from 'vitest';
import { DESKTOP_CAPABILITIES, SERVER_CAPABILITIES, capabilitiesFor, getCapabilities, parseQnMode } from './capabilities';

describe('parseQnMode', () => {
  it('is server when unset or blank', () => {
    expect(parseQnMode(undefined)).toBe('server');
    expect(parseQnMode('')).toBe('server');
    expect(parseQnMode('  ')).toBe('server');
  });

  it('takes server and desktop as written', () => {
    expect(parseQnMode('server')).toBe('server');
    expect(parseQnMode('desktop')).toBe('desktop');
  });

  it('throws on anything else, naming the value and the choices', () => {
    for (const value of ['Desktop', 'desktop ', 'electron', 'true', '1']) {
      expect(() => parseQnMode(value)).toThrow(`QN_MODE=${JSON.stringify(value)} is not a runtime mode: use "server" (the default when unset) or "desktop".`);
    }
  });
});

describe('capabilities', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // Server mode is today's behaviour: changing a value here changes every hosted
  // and self-host install, so it needs its own change, not a mode.
  it("are today's behaviour in server mode", () => {
    expect(SERVER_CAPABILITIES).toEqual({
      mode: 'server',
      allowLocalhostWarehouses: false,
      allowPrivateNetworkHosts: 'per-org',
      slackBot: true,
      email: true,
      publicSharing: true,
      multiTenant: true,
      signInMethods: 'standard',
      localMcp: false,
      scheduler: 'always',
    });
  });

  it('turn off the shared-server features and on the local ones in desktop mode', () => {
    expect(DESKTOP_CAPABILITIES).toEqual({
      mode: 'desktop',
      allowLocalhostWarehouses: true,
      allowPrivateNetworkHosts: 'always',
      slackBot: false,
      email: false,
      publicSharing: false,
      multiTenant: false,
      signInMethods: 'desktop',
      localMcp: true,
      scheduler: 'while-open',
    });
  });

  it('are frozen', () => {
    for (const caps of [SERVER_CAPABILITIES, DESKTOP_CAPABILITIES]) {
      expect(Object.isFrozen(caps)).toBe(true);
      expect(() => {
        (caps as { slackBot: boolean }).slackBot = !caps.slackBot;
      }).toThrow(TypeError);
    }
  });

  it('follow the mode', () => {
    expect(capabilitiesFor('server')).toBe(SERVER_CAPABILITIES);
    expect(capabilitiesFor('desktop')).toBe(DESKTOP_CAPABILITIES);
  });

  it('come from QN_MODE, read per call', () => {
    vi.stubEnv('QN_MODE', undefined);
    expect(getCapabilities()).toBe(SERVER_CAPABILITIES);
    vi.stubEnv('QN_MODE', '');
    expect(getCapabilities()).toBe(SERVER_CAPABILITIES);
    vi.stubEnv('QN_MODE', 'desktop');
    expect(getCapabilities()).toBe(DESKTOP_CAPABILITIES);
    vi.stubEnv('QN_MODE', 'dekstop');
    expect(() => getCapabilities()).toThrow('QN_MODE="dekstop" is not a runtime mode');
  });

  // The root layout hands them to client components as a prop.
  it('survive serialization unchanged', () => {
    for (const caps of [SERVER_CAPABILITIES, DESKTOP_CAPABILITIES]) expect(structuredClone(caps)).toEqual(caps);
  });
});
