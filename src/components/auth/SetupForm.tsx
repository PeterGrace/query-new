'use client';

import { useState } from 'react';
import { signIn } from 'next-auth/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { SetupLinkStatus } from '@/lib/auth/setup';
import { SETUP_ID } from '@/lib/auth/setup-constants';
import { SIGN_IN_FAILED } from '@/lib/auth/sign-in-errors';
import { COMPANY_SETTINGS_PATH } from '@/lib/org-config/first-version';

// The install's first admin starts with the first setup step, which saves its first org config.
const AFTER_SETUP = COMPANY_SETTINGS_PATH;

export const SETUP_LINK_INVALID =
  'This setup link is invalid, expired or already used. Restart the server for a new one: until setup is done, every start prints one.';

interface SetupFormProps {
  status: SetupLinkStatus;
  /** The link's token while it is valid. */
  token: string | null;
  /** BOOTSTRAP_ADMIN_EMAIL, who the link signs in as; null = the address typed here. */
  signInAs: string | null;
}

export function SetupForm({ status, token, signInAs }: SetupFormProps) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(status === 'invalid' ? SETUP_LINK_INVALID : null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    let result: Awaited<ReturnType<typeof signIn>>;
    try {
      result = await signIn(SETUP_ID, { token, email: signInAs ?? email, redirect: false, redirectTo: AFTER_SETUP });
    } catch {
      setError(SIGN_IN_FAILED);
      setLoading(false);
      return;
    }
    if (result?.error) {
      setError(SETUP_LINK_INVALID);
      setLoading(false);
    } else {
      window.location.href = AFTER_SETUP;
    }
  };

  if (status === 'closed') {
    return (
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Already set up</CardTitle>
          <CardDescription>This install has an owner or its own sign-in settings, so setup links no longer work.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild className="w-full">
            <a href="/login">Sign in</a>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Set up this install</CardTitle>
        <CardDescription>
          {signInAs
            ? `Sign in as ${signInAs} to become this install's owner.`
            : "Enter your email to become this install's owner. You'll sign in with it from now on."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <div className="p-3 text-sm text-destructive bg-destructive/10 rounded-md" role="alert">
            {error}
          </div>
        )}
        {token && (
          <form onSubmit={handleSubmit} className="space-y-4">
            {!signInAs && (
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  disabled={loading}
                />
              </div>
            )}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? 'Signing in...' : 'Continue'}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
