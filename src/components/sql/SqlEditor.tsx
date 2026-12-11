'use client';

import { useEffect, useRef, useState } from 'react';
import type { EditorView } from 'codemirror';
import { cn } from '@/lib/utils';

interface SqlEditorProps {
  value: string;
  onChange?: (value: string) => void;
  /** Cmd/Ctrl+Enter. */
  onRun?: () => void;
  readOnly?: boolean;
  ariaLabel?: string;
  className?: string;
}

/**
 * A CodeMirror SQL editor. CodeMirror loads on first mount, so pages that never
 * open one don't ship it; until then the SQL shows as plain text.
 */
export function SqlEditor({ value, onChange, onRun, readOnly = false, ariaLabel = 'SQL', className }: SqlEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const callbacks = useRef({ onChange, onRun });
  const latestValue = useRef(value);
  useEffect(() => {
    callbacks.current = { onChange, onRun };
    latestValue.current = value;
  });

  useEffect(() => {
    let cancelled = false;
    let view: EditorView | undefined;
    void Promise.all([import('codemirror'), import('@codemirror/lang-sql')]).then(([{ basicSetup, EditorView }, { sql }]) => {
      if (cancelled || !hostRef.current) return;
      view = new EditorView({
        parent: hostRef.current,
        doc: latestValue.current,
        extensions: [
          // Ahead of basicSetup, whose keymap binds Mod-Enter to insertBlankLine.
          EditorView.domEventHandlers({
            keydown(event) {
              if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || !callbacks.current.onRun) return false;
              event.preventDefault();
              callbacks.current.onRun();
              return true;
            },
          }),
          basicSetup,
          sql(),
          EditorView.editable.of(!readOnly),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': ariaLabel }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) callbacks.current.onChange?.(update.state.doc.toString());
          }),
          EditorView.theme({
            '&': { fontSize: '12px', backgroundColor: 'transparent', maxHeight: '320px' },
            '&.cm-focused': { outline: 'none' },
            '.cm-scroller': { fontFamily: 'var(--font-mono), ui-monospace, monospace' },
            '.cm-gutters': { backgroundColor: 'transparent', border: 'none' },
          }),
        ],
      });
      viewRef.current = view;
      setLoaded(true);
    });
    return () => {
      cancelled = true;
      view?.destroy();
      viewRef.current = null;
    };
  }, [readOnly, ariaLabel]);

  // Outside changes (Format, Reset, a saved run) replace the document.
  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
    }
  }, [value, loaded]);

  return (
    <div className={cn('overflow-auto', className)}>
      <div ref={hostRef} />
      {!loaded && (
        <pre className="px-3 py-2 text-xs font-mono text-muted-foreground whitespace-pre-wrap break-all">{value}</pre>
      )}
    </div>
  );
}
