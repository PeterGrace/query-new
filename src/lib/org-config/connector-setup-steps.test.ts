import { describe, expect, it } from 'vitest';
import { connectorFormSpec, INTEGRATION_NAMES } from './connector-form';
import { CONNECTOR_SETUP_STEPS } from './connector-setup-steps';

describe('connector setup steps', () => {
  it.each(INTEGRATION_NAMES)('%s has steps, each with its code spans closed', (name) => {
    const steps = CONNECTOR_SETUP_STEPS[name];
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) expect(step.split('`').length % 2, step).toBe(1);
  });

  it.each(INTEGRATION_NAMES)('%s names only settings its form has', (name) => {
    const spec = connectorFormSpec(name);
    const settings = new Set([...spec.fields.map((f) => f.name), ...spec.yamlOnly]);
    // camelCase identifiers in code spans are setting names; values like `inb_abc12` or `query.new` aren't.
    const named = CONNECTOR_SETUP_STEPS[name].flatMap((step) => step.split('`').filter((part, i) => i % 2 === 1 && /^[a-z][a-zA-Z]*$/.test(part)));
    for (const setting of named) expect(settings, setting).toContain(setting);
  });

  it('names a different secret in each New secret step', () => {
    // Saving New secret under a name that exists rotates it, overwriting another connector's credential.
    const names = Object.values(CONNECTOR_SETUP_STEPS).flatMap((steps) =>
      steps.flatMap((step) => [...step.matchAll(/New secret, name it `([^`]+)`/g)].map((m) => m[1])),
    );
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  });
});
