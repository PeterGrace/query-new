'use client';

import { useState, type ReactNode } from 'react';
import { FlaskConical, Loader2, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MAX_MCP_SERVERS, mcpServerSlug, mcpServerToolPrefix } from '@/lib/org-config/mcp-servers';

// The form for integrations.mcp.servers (Settings → Admin → Connectors): one
// row per MCP server, each named however the admin likes, with a Test that
// lists the server's tools through /api/admin/connectors/mcp/servers/test.
// The credential is picked from the org secrets like any connector's.

type Server = Record<string, unknown>;

let lastRowKey = 0;
const newRowKey = () => ++lastRowKey;

interface ServerTest {
  ok: boolean;
  issues: { path: string; message: string }[];
  error: string | null;
  listed?: number;
  tools: { name: string; readOnly: boolean }[];
}

export function McpServersEditor({
  id,
  value,
  onChange,
  renderSecretField,
}: {
  id: string;
  value: unknown;
  onChange: (servers: Server[]) => void;
  /** The connector form's secret picker, for each server's tokenRef. */
  renderSecretField: (id: string, value: string, onChange: (value: string | undefined) => void) => ReactNode;
}) {
  const servers: Server[] = Array.isArray(value) ? value.map((s) => (s !== null && typeof s === 'object' ? (s as Server) : {})) : [];
  // Stable row keys, so a removed row takes its own test result with it. Only
  // add and remove change the list's length while this is mounted: switching
  // to the YAML tab and back mounts it again.
  const [keys, setKeys] = useState<number[]>(() => servers.map(newRowKey));

  const update = (index: number, field: string, fieldValue: unknown) => {
    onChange(
      servers.map((s, i) => {
        if (i !== index) return s;
        const next = { ...s };
        if (fieldValue === undefined) delete next[field];
        else next[field] = fieldValue;
        return next;
      }),
    );
  };
  const add = () => {
    setKeys([...keys, newRowKey()]);
    onChange([...servers, { name: '', url: '' }]);
  };
  const remove = (index: number) => {
    setKeys(keys.filter((_, i) => i !== index));
    onChange(servers.filter((_, i) => i !== index));
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label>
          <span className="font-mono">servers</span>
        </Label>
        <p className="text-xs text-muted-foreground">
          MCP servers over Streamable HTTP (https). Each one&apos;s tools reach the agent as <code>mcp_&lt;name&gt;_&lt;tool&gt;</code>: only the read-only
          ones, in web chat, unless the server allows more.
        </p>
      </div>
      {servers.map((server, i) => (
        <ServerRow
          key={keys[i] ?? `row-${i}`}
          id={`${id}-${keys[i] ?? i}`}
          server={server}
          onField={(field, v) => update(i, field, v)}
          onRemove={() => remove(i)}
          renderSecretField={renderSecretField}
        />
      ))}
      {servers.length === 0 && <p className="text-xs text-muted-foreground">No servers yet.</p>}
      <Button type="button" variant="outline" size="sm" disabled={servers.length >= MAX_MCP_SERVERS} onClick={add}>
        <Plus className="h-4 w-4" />
        Add server
      </Button>
    </div>
  );
}

function ServerRow({
  id,
  server,
  onField,
  onRemove,
  renderSecretField,
}: {
  id: string;
  server: Server;
  onField: (field: string, value: unknown) => void;
  onRemove: () => void;
  renderSecretField: (id: string, value: string, onChange: (value: string | undefined) => void) => ReactNode;
}) {
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<ServerTest | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const name = typeof server.name === 'string' ? server.name : '';
  const slug = mcpServerSlug(name);
  const str = (field: string) => (typeof server[field] === 'string' ? (server[field] as string) : '');
  const set = (field: string, v: unknown) => {
    onField(field, v);
    setTest(null);
  };

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    setTestError(null);
    try {
      const res = await fetch('/api/admin/connectors/mcp/servers/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ server }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Could not run the test');
      setTest(data);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Could not run the test');
    } finally {
      setTesting(false);
    }
  };

  const checkbox = (field: string, label: string, help: string, defaultValue = false) => (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <input
          id={`${id}-${field}`}
          type="checkbox"
          checked={typeof server[field] === 'boolean' ? (server[field] as boolean) : defaultValue}
          onChange={(e) => set(field, e.target.checked)}
          className="h-4 w-4"
        />
        <Label htmlFor={`${id}-${field}`}>{label}</Label>
      </div>
      <p className="text-xs text-muted-foreground">{help}</p>
    </div>
  );

  return (
    <fieldset className="space-y-3 rounded-md border p-3" aria-label={name || 'New MCP server'}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-name`}>Name</Label>
          <Input id={`${id}-name`} value={name} onChange={(e) => set('name', e.target.value)} placeholder="Acme Docs" autoComplete="off" />
          <p className="text-xs text-muted-foreground">
            {slug ? (
              <>
                Tools: <code>{mcpServerToolPrefix(slug)}*</code>
              </>
            ) : (
              'Any name with a letter or digit.'
            )}
          </p>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-url`}>URL</Label>
          <Input
            id={`${id}-url`}
            value={str('url')}
            onChange={(e) => set('url', e.target.value)}
            placeholder="https://mcp.example.com/mcp"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-tokenRef`}>Credential</Label>
        {renderSecretField(`${id}-tokenRef`, str('tokenRef'), (v) => set('tokenRef', v))}
        <p className="text-xs text-muted-foreground">Optional. Sent as Authorization: Bearer, or in the header below.</p>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-authHeader`}>Header</Label>
        <Input
          id={`${id}-authHeader`}
          value={str('authHeader')}
          onChange={(e) => set('authHeader', e.target.value === '' ? undefined : e.target.value)}
          placeholder="Authorization: Bearer"
          autoComplete="off"
          spellCheck={false}
          className="max-w-sm"
        />
      </div>
      {checkbox('enabled', 'Enabled', 'Off keeps the server here without giving runs its tools.', true)}
      {checkbox('allowWrites', 'Allow write tools', "Also tools that don't declare themselves read-only, in web chat only. They act with this credential in runs that read outsiders' text.")}
      {checkbox('allowSlackAndMcp', 'Allow in Slack and MCP runs', 'Read-only tools in Slack and /mcp runs too, for anyone who can start them.')}

      {test && <ServerTestView test={test} />}
      {testError && (
        <p role="alert" className="text-sm text-destructive">
          {testError}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={testing} onClick={() => void runTest()}>
          {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <FlaskConical className="h-4 w-4" />}
          Test server
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
          <Trash2 className="h-4 w-4" />
          Remove
        </Button>
      </div>
    </fieldset>
  );
}

function ServerTestView({ test }: { test: ServerTest }) {
  const reads = test.tools.filter((t) => t.readOnly);
  const writes = test.tools.filter((t) => !t.readOnly);
  return (
    <div role="status" className="space-y-1 rounded-md border p-3 text-sm">
      <p className={test.ok ? 'text-green-700 dark:text-green-500' : 'text-destructive'}>
        {test.ok ? `Connected: ${test.listed ?? test.tools.length} tools listed, ${reads.length} read-only.` : (test.error ?? 'These settings have problems.')}
      </p>
      {(test.issues.length > 0 || test.tools.length > 0) && (
        <ul className="list-disc pl-5 text-xs">
          {test.issues.map((issue) => (
            <li key={`${issue.path}:${issue.message}`} className="text-destructive">
              {issue.path ? `${issue.path}: ${issue.message}` : issue.message}
            </li>
          ))}
          {reads.map((t) => (
            <li key={t.name}>
              <code>{t.name}</code>
            </li>
          ))}
          {writes.map((t) => (
            <li key={t.name} className="text-muted-foreground">
              <code>{t.name}</code> (writes: needs Allow write tools)
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
