// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const signIn = vi.hoisted(() => vi.fn());
vi.mock('next-auth/react', () => ({ signIn }));

const { SetupForm, SETUP_LINK_INVALID } = await import('./SetupForm');

beforeEach(() => {
  signIn.mockReset();
  signIn.mockResolvedValue({ ok: false, status: 401, url: null, error: 'CredentialsSignin' });
});
afterEach(cleanup);

describe('SetupForm', () => {
  it('asks for the email and signs in through the setup provider with the token', async () => {
    render(<SetupForm status="valid" token="tok" signInAs={null} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'owner@acme.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(signIn).toHaveBeenCalledWith('setup', { token: 'tok', email: 'owner@acme.com', redirect: false, redirectTo: '/settings/admin/company' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', SETUP_LINK_INVALID);
  });

  it('signs in as BOOTSTRAP_ADMIN_EMAIL without an email field', async () => {
    render(<SetupForm status="valid" token="tok" signInAs="boss@gmail.com" />);
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.getByText("Sign in as boss@gmail.com to become this install's owner.")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(signIn).toHaveBeenCalledWith('setup', expect.objectContaining({ email: 'boss@gmail.com' })));
  });

  it('explains an invalid link and offers no form', () => {
    render(<SetupForm status="invalid" token={null} signInAs={null} />);
    expect(screen.getByRole('alert').textContent).toBe(SETUP_LINK_INVALID);
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  });

  it('points to sign-in once setup is closed, without claiming there is an owner', () => {
    render(<SetupForm status="closed" token={null} signInAs={null} />);
    expect(screen.getByText('Already set up')).toBeTruthy();
    // Closed also on a pack install or a stored sign-in config, which may have no owner yet.
    expect(screen.getByText('This install has an owner or its own sign-in settings, so setup links no longer work.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login');
  });
});
