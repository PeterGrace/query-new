'use client';

import { useState } from 'react';
import { Check, Copy, Database } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';

/**
 * A query an answer ran, as a pill in the answer's action row. It opens the
 * SQL in a pane on the right instead of expanding inline, so the answer reads
 * through without a block of code in the middle of it.
 */
export function SqlQueryChip({ sql, label }: { sql: string; label: string }) {
  const [copied, setCopied] = useState(false);
  // The agent leads a query with a "-- what this is" line: say it on hover.
  const firstLine = sql.split('\n', 1)[0].trim();
  const hint = firstLine.startsWith('--') ? firstLine.replace(/^--\s*/, '') : undefined;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sql);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Failed to copy to clipboard');
    }
  };

  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="chip" size="chip" title={hint}>
          <Database aria-hidden />
          {label}
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-[520px]">
        <SheetHeader className="flex-row items-center gap-3 border-b py-3 pr-14">
          <SheetTitle className="text-sm">SQL Query</SheetTitle>
          <SheetDescription className="sr-only">{hint ?? 'The query behind this answer'}</SheetDescription>
          <Button variant="chip" size="chip" className="ml-auto" onClick={() => void copy()}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </SheetHeader>
        {/* Wrapped, not scrolled sideways: the pane is narrow, and reading a
            query here matters more than keeping its indentation on long lines. */}
        <pre className="min-h-0 flex-1 overflow-y-auto bg-muted/50 p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
          <code>{sql}</code>
        </pre>
      </SheetContent>
    </Sheet>
  );
}
