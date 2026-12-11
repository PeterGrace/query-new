import { LineCounter, parseDocument, type Node } from 'yaml';

// Lint for the YAML of one semantic.yaml item or section, edited on its own:
// its syntax errors, and the save's validation issues mapped onto it by path
// (the issues' own lines are into the whole edited file, which the page
// doesn't have).

export interface FragmentIssue {
  path: string;
  message: string;
}

export interface FragmentDiagnostic {
  /** 1-based, into the fragment. */
  line: number;
  message: string;
}

/** "metrics[0].composite.of[1]" as ['metrics', 0, 'composite', 'of', 1]. */
export function parseIssuePath(path: string): (string | number)[] {
  return [...path.matchAll(/\[(\d+)\]|([^.[\]]+)/g)].map((m) => (m[1] !== undefined ? Number(m[1]) : m[2]));
}

const startsWith = (path: (string | number)[], prefix: (string | number)[]) => prefix.every((seg, i) => path[i] === seg);

/**
 * The diagnostics for `yaml`, the YAML of the item or section at `prefix`
 * (e.g. ['glossary', 2]): its syntax errors, and each issue at or under
 * `prefix` on the line of the deepest node of its path the fragment has.
 * `unplaced` are the issues that don't map into it.
 */
export function fragmentDiagnostics(yaml: string, prefix: (string | number)[], issues: FragmentIssue[]): { diagnostics: FragmentDiagnostic[]; unplaced: FragmentIssue[] } {
  const lines = new LineCounter();
  const doc = parseDocument(yaml, { lineCounter: lines });
  const diagnostics: FragmentDiagnostic[] = doc.errors.map((err) => ({ line: lines.linePos(err.pos[0]).line, message: err.message.split('\n')[0] }));
  const unplaced: FragmentIssue[] = [];
  for (const issue of issues) {
    const path = parseIssuePath(issue.path);
    if (doc.errors.length > 0 || !startsWith(path, prefix)) {
      unplaced.push(issue);
      continue;
    }
    const rest = path.slice(prefix.length);
    // The whole fragment's issues go on its first line that isn't a comment.
    let line = doc.contents?.range ? lines.linePos(doc.contents.range[0]).line : 1;
    for (let n = rest.length; n > 0; n--) {
      const node = doc.getIn(rest.slice(0, n), true) as Node | undefined;
      if (node && typeof node === 'object' && node.range) {
        line = lines.linePos(node.range[0]).line;
        break;
      }
    }
    diagnostics.push({ line, message: issue.message });
  }
  return { diagnostics, unplaced };
}
