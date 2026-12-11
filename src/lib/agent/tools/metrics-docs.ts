// A metrics reference can run to tens of KB, and a question needs a few
// sections of it. With `topics`, get_metrics_docs returns the core reference
// (the sections integrations.dbt.metricsDocCoreSections names: how to read the
// doc, which table serves which metric), the sections matching the topics, and
// a list of every other heading so the agent can ask for more. The doc lives in
// the org's dbt repo and its headings can change, so sections are matched by
// heading text; a missing core heading is simply left out, and a doc with no
// headings is returned whole.

/**
 * Sections that only mention a topic in their text (not their heading) are
 * added most-mentions first until this many characters, so a broad topic
 * ("revenue") can't pull in half the doc. Heading matches are always included.
 */
const BODY_MATCH_BUDGET_CHARS = 6_000;

interface Section {
  level: number;
  heading: string;
  /** Lines from the heading up to (not including) the next heading of any level. */
  lines: string[];
  parent: number | null;
  children: number[];
}

function normalizeHeading(heading: string): string {
  return heading
    .replace(/`/g, '')
    .replace(/^[\d.]+\s+/, '')
    .trim()
    .toLowerCase();
}

function parseSections(markdown: string): { preamble: string[]; sections: Section[] } {
  const preamble: string[] = [];
  const sections: Section[] = [];
  const stack: number[] = [];
  let inFence = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    // A `# comment` inside a fenced SQL or shell block is not a heading.
    const match = inFence ? null : /^(#{1,4})\s+(.*)$/.exec(line);
    if (!match) {
      if (sections.length === 0) preamble.push(line);
      else sections[sections.length - 1].lines.push(line);
      continue;
    }
    const level = match[1].length;
    while (stack.length > 0 && sections[stack[stack.length - 1]].level >= level) stack.pop();
    const parent = stack.length > 0 ? stack[stack.length - 1] : null;
    sections.push({ level, heading: match[2].trim(), lines: [line], parent, children: [] });
    if (parent !== null) sections[parent].children.push(sections.length - 1);
    stack.push(sections.length - 1);
  }
  return { preamble, sections };
}

function addSubtree(sections: Section[], index: number, into: Set<number>) {
  into.add(index);
  for (const child of sections[index].children) addSubtree(sections, child, into);
}

/**
 * Scope the metrics doc to `topics`: the sections `coreHeadings` names
 * (compared after normalizeHeading, so "overview" names "## 1. `Overview`"),
 * sections whose heading matches a topic (with everything under them), further
 * sections whose text mentions one (within BODY_MATCH_BUDGET_CHARS), the
 * headings above every included section, and an outline of the rest. With no topics, or a doc without headings, the
 * whole doc is returned.
 */
export function scopeMetricsDocs(markdown: string, topics: string[], coreHeadings: readonly string[]): string {
  const needles = topics.map((t) => t.trim().toLowerCase()).filter(Boolean);
  const { preamble, sections } = parseSections(markdown);
  if (needles.length === 0 || sections.length === 0) return markdown;

  const core = new Set(coreHeadings.map(normalizeHeading));
  const included = new Set<number>();
  sections.forEach((section, i) => {
    if (core.has(normalizeHeading(section.heading))) included.add(i);
  });

  const bodyHits: { index: number; hits: number }[] = [];
  sections.forEach((section, i) => {
    const heading = section.heading.toLowerCase();
    // The title heading would match broad topics ("metrics") and pull in the whole doc.
    if (section.level > 1 && needles.some((n) => heading.includes(n))) {
      addSubtree(sections, i, included);
      return;
    }
    const body = section.lines.slice(1).join('\n').toLowerCase();
    const hits = needles.reduce((sum, n) => sum + body.split(n).length - 1, 0);
    if (hits > 0) bodyHits.push({ index: i, hits });
  });
  let budget = BODY_MATCH_BUDGET_CHARS;
  for (const { index } of bodyHits.filter(({ index }) => !included.has(index)).sort((a, b) => b.hits - a.hits)) {
    const size = sections[index].lines.join('\n').length;
    if (size > budget) continue;
    included.add(index);
    budget -= size;
  }

  // Ancestors provide the heading path (e.g. "### 1. Revenue Metrics" above
  // "#### 1.1 ARR") and their own text, which is short and often a caveat that
  // applies to every subsection. Their other subsections are not included.
  const ancestors = new Set<number>();
  for (const index of included) {
    for (let p = sections[index].parent; p !== null; p = sections[p].parent) ancestors.add(p);
  }

  const out: string[] = [
    ...preamble,
    `_Scoped to: ${topics.join(', ')}. Other sections are listed at the end; only if one you need is missing, call get_metrics_docs again with it as a topic._`,
    '',
  ];
  sections.forEach((section, i) => {
    if (included.has(i) || ancestors.has(i)) out.push(...section.lines);
  });

  const omitted = sections.filter((_, i) => !included.has(i) && !ancestors.has(i));
  if (omitted.length > 0) {
    out.push('', '## Other sections (not shown)');
    for (const section of omitted) out.push(`${'  '.repeat(Math.max(0, section.level - 2))}- ${section.heading}`);
  }
  return out.join('\n');
}

/** An acronym such as ARR, DAU or ARPU. */
const ACRONYM = /^[A-Z]{2,6}$/;

/**
 * Synonym pairs from the doc's headings of the form "Name (Other Name)":
 * "1.1 ARR (Annual Recurring Revenue)" gives [ARR, Annual Recurring Revenue].
 * Only a heading with exactly one term in its parentheses counts:
 * "Active Users (DAU / WAU / MAU)" lists sibling metrics, not synonyms, and
 * reading it as a group would let DAU match a MAU-only table. A pair needs an
 * acronym, and terms starting with a digit are dropped, so a qualifier
 * ("Churn Rate (30-Day)", "Net New (32-day rule, self-serve)") is not read as
 * a synonym.
 */
export function metricsDocSynonyms(markdown: string): string[][] {
  const groups: string[][] = [];
  for (const { heading } of parseSections(markdown).sections) {
    const match = /^(.+?)\s*\(([^()]+)\)$/.exec(heading.replace(/`/g, '').replace(/^[\d.]+\s+/, '').trim());
    if (!match) continue;
    const inner = match[2].split(/[/,]/).map((t) => t.trim()).filter(Boolean);
    if (inner.length !== 1) continue;
    const terms = [match[1].trim(), inner[0]].filter((t) => t && !/^\d/.test(t));
    if (terms.length === 2 && terms.some((t) => ACRONYM.test(t))) groups.push(terms);
  }
  return groups;
}
