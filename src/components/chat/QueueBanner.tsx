'use client';

import type { QueueItem } from '@/hooks/useSessionQueue';

interface QueueBannerProps {
  items: QueueItem[];
  onCancel: (runId: string) => Promise<void>;
}

export function QueueBanner({ items, onCancel }: QueueBannerProps) {
  if (items.length === 0) return null;

  return (
    <div className="border-b border-border bg-muted px-4 py-2 flex-shrink-0">
      <div className="flex flex-col gap-1">
        {items.map((item) => (
          <div key={item.runId} className="flex items-center gap-2 text-xs">
            {/* Status indicator */}
            {item.status === 'running' ? (
              <span className="flex items-center gap-1 text-status-running shrink-0">
                <SpinnerIcon className="h-3 w-3 animate-spin" />
                <span className="font-medium">Running</span>
              </span>
            ) : (
              <span className="flex items-center gap-1 text-placeholder shrink-0">
                <ClockIcon className="h-3 w-3" />
                <span className="font-medium">#{item.position}</span>
              </span>
            )}

            {/* User avatar */}
            <div
              title={item.userEmail}
              className="h-5 w-5 rounded-full bg-border flex items-center justify-center text-[9px] font-medium text-muted-foreground shrink-0"
            >
              {item.userInitials}
            </div>

            {/* Message preview */}
            <span className="text-muted-foreground truncate min-w-0">
              {item.messagePreview}
            </span>

            {/* Cancel button */}
            {item.canCancel && (
              <button
                onClick={() => onCancel(item.runId)}
                title="Cancel"
                aria-label="Cancel queued run"
                // Was a bare 14px glyph; the negative margin buys a real hit
                // box without changing the banner's height.
                className="ml-auto shrink-0 flex size-9 items-center justify-center -my-2 md:size-auto md:my-0 text-placeholder hover:text-foreground transition-colors"
              >
                <XIcon className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function SpinnerIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className}>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" strokeDasharray="32" strokeDashoffset="10" strokeLinecap="round" />
    </svg>
  );
}

function ClockIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}

function XIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}
