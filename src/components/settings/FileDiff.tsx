import type { DiffHunk, OrgConfigFileDiff } from '@/lib/org-config/diff';
import { cn } from '@/lib/utils';

// A unified diff of one org config file (src/lib/org-config/diff.ts), as
// Config history and Config files show it.

function hunkHeader(h: DiffHunk): string {
  return `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`;
}

export function FileDiff({ diff, label, className }: { diff: OrgConfigFileDiff; /** Defaults to "Changes to <file>". */ label?: string; className?: string }) {
  return (
    <div className={cn('overflow-hidden rounded-md border', className)} role="group" aria-label={label ?? `Changes to ${diff.file}`}>
      <div className="flex items-center gap-3 border-b bg-muted/50 px-3 py-1.5 text-xs">
        <span className="font-mono font-medium">{diff.file}</span>
        <span className="text-green-700 dark:text-green-400">+{diff.added}</span>
        <span className="text-red-700 dark:text-red-400">-{diff.removed}</span>
      </div>
      <pre className="overflow-x-auto text-xs leading-5">
        {diff.hunks.map((hunk) => (
          <div key={hunkHeader(hunk)}>
            <div className="bg-muted/30 px-3 text-muted-foreground">{hunkHeader(hunk)}</div>
            {hunk.lines.map((line, i) => (
              <div
                key={i}
                className={`px-3 ${line.kind === 'add' ? 'bg-green-500/10' : line.kind === 'remove' ? 'bg-red-500/10' : ''}`}
              >
                {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
                {line.text}
              </div>
            ))}
          </div>
        ))}
      </pre>
    </div>
  );
}
