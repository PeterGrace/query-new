import { isMap, isNode, parseDocument, visit, type Document, type Node } from 'yaml';

// Shared by the org.yaml editors (connection-yaml.ts, the semantic and
// proposal edits): parse a stored file for an in-place edit, refuse an edit
// a YAML alias would leak into, and print it back with only the edited lines
// changed.

export class OrgYamlEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrgYamlEditError';
  }
}

export function parseOrgYaml(orgYaml: string): Document {
  const doc = parseDocument(orgYaml);
  if (doc.errors.length > 0) {
    throw new OrgYamlEditError(`The stored org.yaml isn't valid YAML (${doc.errors[0].message}); fix it through the org config import first`);
  }
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new OrgYamlEditError("The stored org.yaml isn't a mapping; fix it through the org config import first");
  }
  return doc;
}

/**
 * Refuses an edit at `root` when an alias anywhere in the file points at the
 * node there, inside it or above it: the edit mutates anchored nodes in place
 * (or drops them), so the alias would silently change too, or stop resolving.
 */
export function refuseSharedAnchors(doc: Document, root: string[]): void {
  const edited = new Set<Node>();
  for (let i = 1; i <= root.length; i++) {
    const node = doc.getIn(root.slice(0, i), true);
    if (isNode(node)) edited.add(node);
  }
  const target = doc.getIn(root, true);
  if (isNode(target)) visit(target, (_key, node) => { if (isNode(node)) edited.add(node); });
  const shared = new Set<string>();
  visit(doc, { Alias: (_key, alias) => { const to = alias.resolve(doc); if (to && edited.has(to)) shared.add(alias.source); } });
  if (shared.size > 0) {
    const names = [...shared].map((name) => `*${name}`).join(', ');
    throw new OrgYamlEditError(`The stored org.yaml shares part of ${root.join('.')} with another place through a YAML alias (${names}), which this edit would change too; replace the alias with the value through the org config import first`);
  }
}

// Without flowCollectionPadding false, untouched flow sequences ([a, b]) would be reprinted as [ a, b ].
// lineWidth 0: never refold the pack's long lines, so only the edited lines change.
export const printOrgYaml = (doc: Document) => doc.toString({ flowCollectionPadding: false, lineWidth: 0 });
