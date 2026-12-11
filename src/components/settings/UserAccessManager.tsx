'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { INVITE_EXPIRY_DAYS } from '@/lib/roles/invite-expiry';
import { formatDate as formatShownDate } from '@/lib/format-date';

type Role = 'owner' | 'admin' | 'member';

interface AdminUser {
  id: string;
  email: string | null;
  role: Role;
  disabledAt: string | null;
  lastActiveAt: string | null;
}

/** Added ahead of their first sign-in (src/lib/roles/members.ts). */
interface PendingMember {
  id: string;
  email: string;
  role: Role;
  createdAt: string;
  /** Null: an add from before adds expired, which never expires. */
  expiresAt: string | null;
  status: 'pending' | 'expired';
  invitedBy: string | null;
}

interface Removal {
  reassigned: Record<string, number>;
  revokedTokens: number;
}

const ROLE_LABELS: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' };

function formatDate(value: string | null): string {
  if (!value) return 'Never';
  return formatShownDate(value);
}

/**
 * Admin-only: every user's role and disabled state, adding people before they
 * sign in, and removing them. The controls mirror the server's rules
 * (src/lib/roles/manage.ts, src/lib/roles/members.ts) so nobody is offered a
 * change that would be refused; the server still enforces them.
 */
export function UserAccessManager() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  // canDisable: false in an org other than the deployment's own (disabling is per account).
  const [viewer, setViewer] = useState<{ email: string; role: Role | null; canDisable?: boolean } | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<string | null>(null);
  const [added, setAdded] = useState<PendingMember[]>([]);
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<Role>('member');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<{ user: AdminUser; successorId: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/users');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not load users');
      setUsers(data.users ?? []);
      setAdded(data.pending ?? []);
      setViewer(data.viewer ?? null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load users');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // A role change or removal also closes that person's pending add server-side,
  // so re-read the list rather than leave a row whose Cancel would 404.
  const refreshPending = async () => {
    try {
      const res = await fetch('/api/admin/users');
      const data = await res.json();
      if (res.ok) setAdded(data.pending ?? []);
    } catch {
      // Keep the list as it is; reloading the page refreshes it.
    }
  };

  const isOwner = viewer?.role === 'owner';
  const canChange = (user: AdminUser) =>
    user.email !== viewer?.email && (isOwner || user.role !== 'owner');

  const update = async (user: AdminUser, change: { role?: Role; disabled?: boolean }) => {
    setPending(user.id);
    try {
      const res = await fetch(`/api/admin/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Could not update user');
      setUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, role: data.user.role, disabledAt: data.user.disabledAt } : u)),
      );
      toast.success(`Updated ${user.email}`);
      if (change.role) void refreshPending();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update user');
    } finally {
      setPending(null);
    }
  };

  const toggleDisabled = (user: AdminUser) => {
    if (user.disabledAt) {
      void update(user, { disabled: false });
      return;
    }
    if (!confirm(`Disable ${user.email}? They are signed out, can't sign in again, and every MCP token they have is revoked.`)) {
      return;
    }
    void update(user, { disabled: true });
  };

  const addMember = async (e: FormEvent) => {
    e.preventDefault();
    setAdding(true);
    try {
      const res = await fetch('/api/admin/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: newEmail, role: newRole }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Could not add member');
      setAdded((prev) => [...prev, data.pending].sort((a, b) => a.email.localeCompare(b.email)));
      setNewEmail('');
      setNewRole('member');
      toast.success(`Added ${data.pending.email}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add member');
    } finally {
      setAdding(false);
    }
  };

  const cancelAdd = async (invite: PendingMember) => {
    setPending(invite.id);
    try {
      const res = await fetch(`/api/admin/invites/${invite.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Could not cancel');
      setAdded((prev) => prev.filter((p) => p.id !== invite.id));
      toast.success(`Cancelled adding ${invite.email}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not cancel');
    } finally {
      setPending(null);
    }
  };

  const resendAdd = async (invite: PendingMember) => {
    setPending(invite.id);
    try {
      const res = await fetch(`/api/admin/invites/${invite.id}/resend`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Could not resend');
      setAdded((prev) => prev.map((p) => (p.id === invite.id ? data.pending : p)));
      toast.success(`${invite.email} can join until ${formatDate(data.pending.expiresAt)}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not resend');
    } finally {
      setPending(null);
    }
  };

  // Who can take over a removed user's content: anyone else still active.
  const successorsFor = (user: AdminUser) => users.filter((u) => u.id !== user.id && !u.disabledAt);

  const startRemove = (user: AdminUser) => {
    const candidates = successorsFor(user);
    const self = candidates.find((u) => u.email === viewer?.email);
    setRemoving({ user, successorId: (self ?? candidates[0])?.id ?? '' });
  };

  const remove = async () => {
    if (!removing) return;
    const { user, successorId } = removing;
    setPending(user.id);
    try {
      const res = await fetch(`/api/admin/users/${user.id}/remove`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reassignTo: successorId }),
      });
      const data: Removal & { error?: string } = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Could not remove user');
      const successor = users.find((u) => u.id === successorId)?.email;
      const moved = Object.values(data.reassigned).reduce((sum, n) => sum + n, 0);
      setUsers((prev) => prev.filter((u) => u.id !== user.id));
      setRemoving(null);
      void refreshPending();
      toast.success(`Removed ${user.email}; ${moved} item${moved === 1 ? '' : 's'} moved to ${successor}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not remove user');
    } finally {
      setPending(null);
    }
  };

  const query = search.trim().toLowerCase();
  const filtered = users.filter((u) => (u.email ?? '').toLowerCase().includes(query));
  const assignableRoles = (Object.keys(ROLE_LABELS) as Role[]).filter((role) => isOwner || role !== 'owner');

  if (loading) {
    return <p className="text-sm text-muted-foreground">Loading users…</p>;
  }

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        Admins can use admin tools and manage members and admins. Owners can also manage owners.
        Disabling a user signs them out and revokes their MCP tokens.
      </p>

      <form onSubmit={addMember} className="space-y-2 rounded-md border p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="email"
            aria-label="Email to add"
            placeholder="name@company.com"
            className="min-w-48 flex-1"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            required
          />
          <select
            aria-label="Role for the new member"
            className="rounded-md border bg-background px-2 py-1 text-sm"
            value={newRole}
            onChange={(e) => setNewRole(e.target.value as Role)}
          >
            {assignableRoles.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </select>
          <Button type="submit" size="sm" disabled={adding || !newEmail.trim()}>
            {adding && <Loader2 className="h-4 w-4 animate-spin" />}
            Add member
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          They get this role the first time they sign in, within {INVITE_EXPIRY_DAYS} days. They still have to pass your
          sign-in rules: an email outside your allowed domains can&apos;t be added, and adding someone doesn&apos;t let
          them past the rules.
        </p>
        {added.length > 0 && (
          <div className="divide-y rounded-md border">
            {added.map((invite) => (
              <div key={invite.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                  <span className="max-w-full truncate">{invite.email}</span>
                  <Badge variant="secondary">{ROLE_LABELS[invite.role]}</Badge>
                  {invite.status === 'expired' ? (
                    <>
                      <Badge variant="destructive">Expired</Badge>
                      <span className="text-xs text-muted-foreground">on {formatDate(invite.expiresAt)}</span>
                    </>
                  ) : (
                    <>
                      <span className="text-xs text-muted-foreground">Waiting for first sign-in</span>
                      {invite.expiresAt && (
                        <span className="text-xs text-muted-foreground">· expires {formatDate(invite.expiresAt)}</span>
                      )}
                    </>
                  )}
                </p>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Give ${invite.email} another ${INVITE_EXPIRY_DAYS} days to join`}
                    disabled={pending === invite.id || (!isOwner && invite.role === 'owner')}
                    onClick={() => void resendAdd(invite)}
                  >
                    Resend
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Cancel adding ${invite.email}`}
                    disabled={pending === invite.id || (!isOwner && invite.role === 'owner')}
                    onClick={() => void cancelAdd(invite)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </form>

      <Input placeholder="Search users by email..." value={search} onChange={(e) => setSearch(e.target.value)} />

      <div className="max-h-96 overflow-y-auto rounded-md border divide-y">
        {filtered.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">No users found</p>
        ) : (
          filtered.map((user) => {
            const editable = canChange(user);
            const busy = pending === user.id;
            return (
              <div key={user.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <span className="truncate">{user.email}</span>
                    {user.email === viewer?.email && <Badge variant="secondary">You</Badge>}
                    {user.disabledAt && <Badge variant="destructive">Disabled</Badge>}
                  </p>
                  <p className="text-xs text-muted-foreground">Last active {formatDate(user.lastActiveAt)}</p>
                </div>
                <div className="flex items-center gap-2">
                  {busy && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                  <select
                    aria-label={`Role of ${user.email}`}
                    className="rounded-md border bg-background px-2 py-1 text-sm"
                    value={user.role}
                    disabled={!editable || busy}
                    onChange={(e) => void update(user, { role: e.target.value as Role })}
                  >
                    {(Object.keys(ROLE_LABELS) as Role[])
                      .filter((role) => isOwner || role !== 'owner' || user.role === 'owner')
                      .map((role) => (
                        <option key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </option>
                      ))}
                  </select>
                  {viewer?.canDisable !== false && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!editable || busy}
                      onClick={() => toggleDisabled(user)}
                    >
                      {user.disabledAt ? 'Enable' : 'Disable'}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Remove ${user.email}`}
                    disabled={!editable || busy}
                    onClick={() => startRemove(user)}
                  >
                    Remove
                  </Button>
                </div>
                {removing?.user.id === user.id && (
                  <div className="w-full space-y-2 rounded-md bg-muted/50 p-3 text-sm">
                    <p>
                      {viewer?.canDisable === false
                        ? `Remove ${user.email} from this organization? Their MCP tokens for it are revoked, and they leave this list. Their sessions, dashboards, workflows, decks, papers, scheduled queries and labels here move to:`
                        : `Remove ${user.email}? They're signed out, their MCP tokens are revoked, and they leave this list. Their sessions, dashboards, workflows, decks, papers, scheduled queries and labels move to:`}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label={`Who takes over from ${user.email}`}
                        className="rounded-md border bg-background px-2 py-1 text-sm"
                        value={removing.successorId}
                        onChange={(e) => setRemoving({ user, successorId: e.target.value })}
                      >
                        {successorsFor(user).map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.email}
                          </option>
                        ))}
                      </select>
                      <Button
                        variant="destructive"
                        size="sm"
                        disabled={busy || !removing.successorId}
                        onClick={() => void remove()}
                      >
                        Remove and hand over
                      </Button>
                      <Button variant="ghost" size="sm" disabled={busy} onClick={() => setRemoving(null)}>
                        Keep
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">Adding them again lets them back in.</p>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
