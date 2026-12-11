'use client';

import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

const COPIED_RESET_MS = 2000;

/**
 * A markdown `<pre>` with a copy button pinned to its top right. The button is
 * revealed on hover or keyboard focus, and always visible below md because
 * touch screens have no hover. The text is read from the DOM at click time so
 * it is correct even while the block is still streaming in.
 */
export function CopyablePre({ children, className, ...props }: ComponentPropsWithoutRef<'pre'>) {
  const preRef = useRef<HTMLPreElement>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [isCopied, setIsCopied] = useState(false);

  useEffect(() => () => clearTimeout(resetTimer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(preRef.current?.textContent ?? '');
      setIsCopied(true);
      clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setIsCopied(false), COPIED_RESET_MS);
    } catch (err) {
      console.error('[CopyablePre] Copy failed:', err);
      toast.error('Failed to copy to clipboard');
    }
  };

  return (
    <div className="relative group/code my-2">
      <pre ref={preRef} className={className} {...props}>
        {children}
      </pre>
      <Button
        type="button"
        variant="secondary"
        size="icon-xs"
        onClick={copy}
        aria-label={isCopied ? 'Copied' : 'Copy code'}
        title={isCopied ? 'Copied' : 'Copy code'}
        className={cn(
          'absolute top-1.5 right-1.5 transition-opacity',
          'opacity-100 md:opacity-0 md:group-hover/code:opacity-100 focus-visible:opacity-100',
        )}
      >
        {isCopied ? (
          <Check className="size-3.5 text-green-500 dark:text-green-400" />
        ) : (
          <Copy className="size-3.5" />
        )}
      </Button>
    </div>
  );
}
