'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { EditorView } from 'codemirror';
import { cn } from '@/lib/utils';

export interface ConfigEditorDiagnostic {
  /** 1-based; clamped to the document. */
  line: number;
  message: string;
}

export interface ConfigCodeEditorHandle {
  /** Moves the cursor to the start of `line` (1-based), scrolls it to the top and focuses the editor; before CodeMirror loads, once it has. */
  goToLine: (line: number) => void;
  /** Opens CodeMirror's search panel. */
  openSearch: () => void;
}

interface ConfigCodeEditorProps {
  value: string;
  language: 'markdown' | 'yaml';
  onChange?: (value: string) => void;
  /** Cmd/Ctrl+S. */
  onSave?: () => void;
  readOnly?: boolean;
  diagnostics?: ConfigEditorDiagnostic[];
  /** Each new value opens the search panel, once CodeMirror has loaded; 0 never does. */
  searchRequest?: number;
  ariaLabel: string;
  className?: string;
}

// Token colors as Tailwind classes, so they follow the light/dark theme the
// way the rest of the page does (CodeMirror's default style is light-only).
async function highlighting() {
  const [{ HighlightStyle, syntaxHighlighting }, { tags: t }] = await Promise.all([import('@codemirror/language'), import('@lezer/highlight')]);
  return syntaxHighlighting(
    HighlightStyle.define([
      { tag: [t.heading, t.strong], class: 'font-semibold text-foreground' },
      { tag: t.emphasis, class: 'italic' },
      { tag: [t.propertyName, t.definition(t.propertyName)], class: 'text-sky-700 dark:text-sky-300' },
      { tag: [t.string, t.special(t.string)], class: 'text-emerald-700 dark:text-emerald-300' },
      { tag: [t.number, t.bool, t.null, t.atom], class: 'text-amber-700 dark:text-amber-300' },
      { tag: [t.keyword, t.typeName], class: 'text-purple-700 dark:text-purple-300' },
      { tag: [t.comment, t.meta], class: 'italic text-muted-foreground' },
      { tag: [t.link, t.url], class: 'underline text-sky-700 dark:text-sky-300' },
      { tag: t.monospace, class: 'text-rose-700 dark:text-rose-300' },
      // Markdown's marks (#, *, `) and YAML's punctuation stay quiet.
      { tag: [t.processingInstruction, t.punctuation, t.separator, t.contentSeparator], class: 'text-muted-foreground' },
    ]),
  );
}

function moveTo(view: EditorView, scrollIntoView: typeof EditorView.scrollIntoView, line: number) {
  const at = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines));
  view.dispatch({ selection: { anchor: at.from }, effects: scrollIntoView(at.from, { y: 'start', yMargin: 24 }) });
  view.focus();
}

/**
 * A CodeMirror editor (or read-only viewer) for an org config file: markdown
 * or YAML highlighting, search (Cmd/Ctrl+F), lint diagnostics by line. Like
 * SqlEditor, CodeMirror loads on first mount; until then the text shows plain.
 */
export const ConfigCodeEditor = forwardRef<ConfigCodeEditorHandle, ConfigCodeEditorProps>(function ConfigCodeEditor(
  { value, language, onChange, onSave, readOnly = false, diagnostics, searchRequest = 0, ariaLabel, className },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const modulesRef = useRef<{
    setDiagnostics: typeof import('@codemirror/lint').setDiagnostics;
    openSearchPanel: typeof import('@codemirror/search').openSearchPanel;
    scrollIntoView: typeof EditorView.scrollIntoView;
  } | null>(null);
  const [loaded, setLoaded] = useState(false);
  /** A goToLine that came before CodeMirror loaded, e.g. a deep link's. */
  const pendingLine = useRef<number | null>(null);
  const callbacks = useRef({ onChange, onSave });
  const latestValue = useRef(value);
  useEffect(() => {
    callbacks.current = { onChange, onSave };
    latestValue.current = value;
  });

  useEffect(() => {
    let cancelled = false;
    let view: EditorView | undefined;
    void Promise.all([
      import('codemirror'),
      language === 'yaml' ? import('@codemirror/lang-yaml').then((m) => m.yaml()) : import('@codemirror/lang-markdown').then((m) => m.markdown()),
      import('@codemirror/lint'),
      import('@codemirror/search'),
      import('@codemirror/state'),
      highlighting(),
    ]).then(([{ basicSetup, EditorView }, lang, lint, search, { EditorState }, highlight]) => {
      if (cancelled || !hostRef.current) return;
      view = new EditorView({
        parent: hostRef.current,
        doc: latestValue.current,
        extensions: [
          EditorView.domEventHandlers({
            keydown(event) {
              if (event.key.toLowerCase() !== 's' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return false;
              // Never the browser's "Save page", even where saving does nothing.
              event.preventDefault();
              callbacks.current.onSave?.();
              return true;
            },
          }),
          basicSetup,
          lang,
          highlight,
          lint.lintGutter(),
          EditorState.readOnly.of(readOnly),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': ariaLabel, 'aria-readonly': String(readOnly) }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) callbacks.current.onChange?.(update.state.doc.toString());
          }),
          EditorView.theme({
            '&': { fontSize: '13px', backgroundColor: 'transparent', height: '100%' },
            '&.cm-focused': { outline: 'none' },
            '.cm-scroller': { fontFamily: 'var(--font-mono), ui-monospace, monospace' },
            '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'var(--muted-foreground)' },
            '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in oklab, var(--muted) 60%, transparent)' },
            '.cm-cursor': { borderLeftColor: 'var(--foreground)' },
            '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
              backgroundColor: 'color-mix(in oklab, var(--primary) 25%, transparent) !important',
            },
            '.cm-panels': { backgroundColor: 'var(--popover)', color: 'var(--popover-foreground)', borderColor: 'var(--border)' },
            '.cm-panels input, .cm-panels button': { color: 'inherit' },
            '.cm-searchMatch': { backgroundColor: 'color-mix(in oklab, #facc15 35%, transparent)' },
            '.cm-tooltip': { backgroundColor: 'var(--popover)', color: 'var(--popover-foreground)', borderColor: 'var(--border)' },
          }),
        ],
      });
      viewRef.current = view;
      modulesRef.current = { setDiagnostics: lint.setDiagnostics, openSearchPanel: search.openSearchPanel, scrollIntoView: EditorView.scrollIntoView };
      setLoaded(true);
    });
    return () => {
      cancelled = true;
      view?.destroy();
      viewRef.current = null;
      setLoaded(false);
    };
  }, [language, readOnly, ariaLabel]);

  // A line asked for before CodeMirror loaded: only once the loaded render has
  // given the host its height (h-full) and the browser has laid it out, or the
  // scroller has nothing to scroll and the cursor moves without the view.
  useEffect(() => {
    if (!loaded || pendingLine.current === null) return;
    const frame = requestAnimationFrame(() => {
      const view = viewRef.current;
      const modules = modulesRef.current;
      if (!view || !modules || pendingLine.current === null) return;
      moveTo(view, modules.scrollIntoView, pendingLine.current);
      pendingLine.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [loaded]);

  // Outside changes (a restored draft, a reload after saving) replace the document.
  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
    }
  }, [value, loaded]);

  useEffect(() => {
    const view = viewRef.current;
    const modules = modulesRef.current;
    if (!view || !modules) return;
    const doc = view.state.doc;
    view.dispatch(
      modules.setDiagnostics(
        view.state,
        (diagnostics ?? []).map(({ line, message }) => {
          const at = doc.line(Math.min(Math.max(1, line), doc.lines));
          return { from: at.from, to: at.to, severity: 'error' as const, message };
        }),
      ),
    );
  }, [diagnostics, loaded]);

  // Once per request: switching read-only recreates the view, which mustn't reopen it.
  const searchHandled = useRef(0);
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !modulesRef.current || searchRequest <= searchHandled.current) return;
    searchHandled.current = searchRequest;
    modulesRef.current.openSearchPanel(view);
  }, [searchRequest, loaded]);

  useImperativeHandle(ref, () => ({
    goToLine(line) {
      const view = viewRef.current;
      const modules = modulesRef.current;
      if (!view || !modules) {
        pendingLine.current = line;
        return;
      }
      moveTo(view, modules.scrollIntoView, line);
    },
    openSearch() {
      const view = viewRef.current;
      if (view && modulesRef.current) modulesRef.current.openSearchPanel(view);
    },
  }), []);

  return (
    <div className={cn('overflow-hidden', className)} data-language={language}>
      <div ref={hostRef} className={loaded ? 'h-full' : undefined} />
      {!loaded && <pre className="h-full overflow-auto px-3 py-2 font-mono text-xs whitespace-pre-wrap break-all text-muted-foreground">{value}</pre>}
    </div>
  );
});
