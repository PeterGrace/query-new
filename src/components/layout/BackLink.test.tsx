// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { BackLink } from './BackLink';

afterEach(cleanup);

describe('BackLink', () => {
  it('links to its parent page under the given label', () => {
    render(<BackLink href="/settings?tab=data">Settings</BackLink>);
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/settings?tab=data');
  });
});
