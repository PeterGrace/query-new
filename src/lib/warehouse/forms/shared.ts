import type { FormFieldInput } from './form.ts';

export const SSL_MODE_LABELS: Record<string, string> = {
  disable: 'Off',
  require: 'Encrypted, certificate not checked',
  'verify-full': 'Encrypted, certificate checked (recommended)',
};

/** auth.mode "password" and its secret: the engines that sign in with a database password. */
export const PASSWORD_AUTH: readonly FormFieldInput[] = [
  { key: 'auth.mode', label: 'Sign in with', kind: 'select', optionLabels: { password: 'Password' }, help: 'How the user signs in.' },
  { key: 'auth.secretRef', label: 'Password', kind: 'secret', help: "The user's password, stored as an org secret." },
];
