'use client';

import { useEffect, useState } from 'react';
import { FileCode2, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TYPING } from '@/lib/workflow-app/build-activity';
import { highlightCode, languageForPath } from '@/lib/code-highlight';

/**
 * Types out the files from a write_app_files call, one after another, so the
 * user watches the code being written. Purely presentational: the files are
 * already complete when the tool call streams in. Remount (key) per batch.
 */
export function CodeTyper({ files, lines = 14, className }: { files: Array<{ path: string; contents: string }>; lines?: number; className?: string }) {
  const [fileIdx, setFileIdx] = useState(0);
  const [chars, setChars] = useState(0);

  useEffect(() => {
    const file = files[fileIdx];
    if (!file) return;
    const duration = Math.min(TYPING.maxMsPerFile, file.contents.length / TYPING.charsPerMs);
    const started = performance.now();
    let raf = 0;
    let pause: ReturnType<typeof setTimeout> | undefined;
    const tick = (t: number) => {
      const p = Math.min(1, (t - started) / Math.max(1, duration));
      setChars(Math.floor(p * file.contents.length));
      if (p < 1) raf = requestAnimationFrame(tick);
      else if (fileIdx < files.length - 1) {
        // Brief pause on the finished file before moving to the next.
        pause = setTimeout(() => {
          setChars(0);
          setFileIdx((i) => i + 1);
        }, TYPING.pauseMs);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(pause);
    };
  }, [files, fileIdx]);

  const file = files[fileIdx];
  if (!file) return null;
  const typed = file.contents.slice(0, chars);
  const visible = typed.split('\n').slice(-lines);
  const done = fileIdx === files.length - 1 && chars >= file.contents.length;

  return (
    <div className={cn('overflow-hidden rounded-lg border bg-background', className)}>
      <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5 text-xs">
        <FileCode2 className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="truncate font-mono">{file.path}</span>
        <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">
          {files.length > 1 ? `${fileIdx + 1}/${files.length}` : ''}
        </span>
        {!done && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
      </div>
      <pre className="qn-code overflow-hidden px-3 py-2 font-mono text-[11px] leading-[1.55]" style={{ height: `${lines * 1.55 + 1}em` }}>
        <span dangerouslySetInnerHTML={{ __html: highlightCode(visible.join('\n'), languageForPath(file.path)) }} />
        {!done && <span className="ml-px inline-block h-[1.1em] w-[0.5em] translate-y-[0.15em] animate-pulse bg-foreground/70" />}
      </pre>
    </div>
  );
}

/**
 * Stand-in while the model composes files and nothing has streamed yet:
 * code-shaped lines drawing in, so the view reads as "writing" not "stuck".
 */
export function ComposingCode({ lines = 12, className }: { lines?: number; className?: string }) {
  // Deterministic "indentation + length" pattern that reads like JSX.
  const shape = [[0, 55], [0, 70], [1, 40], [2, 62], [2, 48], [3, 35], [2, 20], [1, 30], [0, 12], [0, 0], [0, 64], [1, 52], [1, 44], [0, 18]];
  return (
    <div className={cn('overflow-hidden rounded-lg border bg-background', className)}>
      <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
        <FileCode2 className="h-3.5 w-3.5" />
        <span>Writing the next file…</span>
        <Loader2 className="ml-auto h-3 w-3 animate-spin" />
      </div>
      <div className="space-y-[0.55em] px-3 py-2.5 text-[11px]" style={{ height: `${lines * 1.55 + 1}em` }}>
        {shape.slice(0, lines).map(([indent, width], i) => (
          <div
            key={i}
            className="h-[1em] rounded-sm bg-muted-foreground/15 animate-pulse"
            style={{ marginLeft: `${indent * 1.5}em`, width: `${width}%`, animationDelay: `${i * 120}ms`, opacity: width ? undefined : 0 }}
          />
        ))}
      </div>
    </div>
  );
}
