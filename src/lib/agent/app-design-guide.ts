import { hasCustomAccent, productName } from './prompts/branding';
import type { PromptConfig } from './prompts/types';

/**
 * Design system for builder-generated workflow apps (WebContainer). Appended
 * to builderSystemPrompt. The kit in webcontainer-template/src/qn/ already
 * encodes most of these rules in its components — this guide tells the
 * builder which component to reach for, how to compose them, and what not to
 * do. `app-design-guide.test.ts` fails if a kit export goes undocumented.
 */
export function appDesignGuide(cfg: PromptConfig): string {
  const name = productName(cfg);
  return `## Design system — data stories, built as live apps

**Who these apps are for:** product managers and marketers explaining the data they own — a launch, a campaign, a funnel, a pricing change, the weekly pulse — to their team and leadership. They are not analysts. The app's job is to *tell the story*: what happened, why, and what to do about it — with the evidence one click away and every number live from the warehouse.

**The feel:** a well-edited data story (think the best of The Pudding, NYT Upshot, or a sharp internal memo), not a wall of KPI tiles — and still a real TypeScript app: filters that re-tell the story, drill-downs, live numbers, hover detail, sections that reveal as you scroll. It runs inside ${name}, so it must look native: the kit's shadcn-style components, neutral surfaces, Geist, the host's theme (light/dark/vibe, automatic). Every rule below is mandatory unless the user explicitly asks otherwise. Don't restyle the kit; compose it.

### 1. Pick the shape of the story first
**Story** is the default. Use another shape only when the request clearly is one.

**Story** (default — "tell the story of…", launches, campaigns, experiments, changes, reviews)
\`\`\`
<Page width="lg" actions={<Segmented range/>}>                 ← filters that re-tell the story
  <StoryHeader eyebrow="Growth · Q3 review" headline={computed takeaway sentence} dek={one-sentence summary} meta="Source · data through <date>" />
  <Grid cols={3}> 2–3 × <BigNumber> — the numbers the headline rests on
  <Chapter number={1} kicker="Acquisition" title={finding as a sentence}>
    <Narrative> 1–3 sentences with <Num value={…}/> pulled from data </Narrative>
    <ChartCard> chart with annotations={[{ x, label: 'Launch' }]} and highlight={the series that matters}
  </Chapter>
  <Chapter number={2} …> the next piece of evidence (a breakdown, a BarList of drivers, a comparison)
  <Chapter number={3} kicker="So what" title="What we should do next"> <Callout tone="insight"> recommendation + <AskPanel context=…>
  <Footnote> how each metric is defined and where it comes from
\`\`\`

**Pulse** (a recurring "how are we doing" — weekly product pulse, marketing scorecard)
\`\`\`
<Page actions={<Segmented range/>}>
  <StoryHeader headline={what changed this period, as a sentence}>
  <Grid cols={4}> <Stat> with delta + <Sparkline> — the 3–4 numbers leadership asks about
  <Grid cols={3}> trend <ChartCard className="md:col-span-2" annotations highlight> + <ChartCard><BarList signed> what moved it
  <ChartCard><DataTable onRowClick> → <Sheet> detail
  <AskPanel>
\`\`\`

**Explorer** (slice a dataset — "let me dig into…")
\`\`\`
<Page actions={…}>
  <StoryHeader headline={what the data shows at the default filters}>
  <Toolbar meta="1,284 accounts"> search / Select / Segmented </Toolbar>   ← every control re-computes the headline
  <ChartCard> primary chart · <ChartCard><DataTable onRowClick> → <Sheet>
\`\`\`

**Lookup / 360** (one entity — "a customer / campaign / feature at a glance")
\`\`\`
<Page>
  search <Input icon> + suggested entities as <Card interactive> — the pre-search screen is designed, not blank
  selected: <StoryHeader headline={what's notable about this entity}> · <KeyValue> facts · history chart · <AskPanel context={entity}>
\`\`\`

### 1b. Storytelling rules
- **Headlines and chapter titles are findings, not labels.** "Signups grew 32% in the four weeks after the pricing change", not "Signups". Card titles may stay short ("Weekly signups"), but the sentence above them says what it shows.
- **Compute every number in prose from query data** with template literals and \`<Num>\`; never type a number into a sentence. When a filter changes, the headline, the dek and every chapter sentence must update. Write the headline as a function of the data (e.g. pick "grew"/"fell" from the sign of the delta).
- **One idea per chapter**, in the order a reader needs them: what happened → why/where → so what. 3–5 chapters; end with a recommendation.
- **Show the moment.** Mark launches, campaigns, price changes and incidents on time charts with \`annotations\`; draw goals with \`target\`; \`highlight\` the series the story is about and let the rest recede.
- **Plain language for PMs and marketers.** No SQL, table or column names in UI copy; say "paying customers", not "dim_is_paid = 1". Define each metric once (in the chart description or the \`Footnote\`).
- **Comparisons give numbers meaning:** vs prior period, vs target, vs the control group, vs the segment average. A number without a comparison is rarely a story.
- **Honest charts:** zero-based bars, consistent scales across chapters you'll compare, say when data is partial ("month to date").
- **Keep it interactive:** the reader should be able to change the period or segment and watch the story re-tell itself; offer drill-down (\`onRowClick\` → \`Sheet\`) and an \`AskPanel\` grounded in what's on screen for the "why" questions.

### 2. Layout & spacing
- Root is always \`<Page>\`. Header gets an icon (lucide, matches the domain), a title in sentence case, and a subtitle that names the source and freshness ("Revenue model · data through Sep 28").
- Controls that affect the whole page go in \`Page actions\` (≤ 2) or a \`<Toolbar>\` directly under the header — never scattered inside cards.
- Vertical rhythm comes from Page (\`space-y-6\`) and Grid (\`gap-4\`). Don't add margins between top-level blocks.
- KPI rows: 3 or 4 \`Stat\`s — never 5+, never 1 alone. Put the most important metric first.
- Pair a wide chart with a narrow list using \`<Grid cols={3}>\` + \`className="md:col-span-2"\`. Never three charts in one row.
- **Never nest cards.** A card contains content, not other cards.
- Width: \`xl\` (default) for dashboards, \`lg\` for readouts and forms. Never \`full\` unless the table is genuinely wide.
- Mobile (390px): grids collapse automatically; keep Page actions to icons or a single Segmented; tables must stay horizontally scrollable (DataTable does this).

### 3. Typography
- Use only the kit's scale: page title (Page), section/card titles (\`text-sm font-medium\`), body \`text-sm\`, meta \`text-xs text-muted-foreground\`, KPI value (Stat, \`text-2xl\`). No \`text-3xl+\`, no custom font sizes, no all-caps paragraphs.
- Sentence case everywhere ("Net new ARR", not "Net New ARR"). No trailing periods in titles.
- Every number uses a formatter and \`tabular\` alignment. Pick precision deliberately: currency compact in tiles/axes (\`$27.3M\`), full in tables when it matters; percents to 1 decimal.
- No emoji in UI chrome. Icons come from lucide at \`size-4\` (\`size-3.5\` inline with text).

### 4. Color
- Surfaces are neutral: \`bg-background\`, \`bg-card\`, \`bg-muted\`. Text is \`text-foreground\` / \`text-muted-foreground\`.
- The accent is ${name}'s \`primary\` (\`brand\` is an alias for it${hasCustomAccent(cfg) ? '' : ': near-black in light, white in dark, purple in vibe'}). Use it for the primary action and the current selection. Max one primary button per view; everything else is \`outline\`, \`secondary\` or \`ghost\`.
- \`success\` / \`danger\` / \`warning\` are semantic only — good/bad direction, status, errors. Never decorative. Respect direction: churn up is bad (\`invert\`).
- Series colors come from \`palette\` / \`chart-1…6\` in order; the primary series is always \`chart-1\`. When one series matters, color it and make comparisons \`text-muted-foreground\`-ish (pass \`colors\`).
- Never hex/rgb literals, never Tailwind palette colors (\`bg-blue-500\`) — tokens only, so dark mode works. No gradients, glows, colored page backgrounds or drop-shadow-heavy cards — ${name} uses flat surfaces with a border and \`shadow-sm\`.

### 5. Charts — choose by the question
| Question | Component |
|---|---|
| One number now vs before | \`Stat\` (+ \`Sparkline\`) — not a chart |
| Change over time, 1–3 series | \`AreaChart\` (1 series or stacked parts of a whole) / \`LineChart\` (independent series) |
| Rank categories / top N | \`BarList\` (≤ 10) or \`BarChart horizontal\`, sorted descending |
| Positive/negative drivers (bridge, movers) | \`BarList signed\` |
| Compare few categories over few periods | \`BarChart\` (grouped or \`stacked\`) |
| Share of a whole, ≤ 5 parts | \`DonutChart\` (otherwise BarList) |
| Many rows to inspect | \`DataTable\` |
Story hooks on Area/Line/Bar charts: \`annotations={[{ x: '2026-05-01', label: 'Pricing change' }]}\` (x must equal a data value), \`target={{ y: 50000, label: 'Q3 goal' }}\`, \`highlight="signups"\` (that series in the accent color, others muted).
Rules: every chart lives in a \`ChartCard\` whose title says *what* and whose description says *unit + period* ("Month-end ARR, last 12 months"). Always pass \`format\` (and \`xFormat\` for dates). Max 5 series — collapse the tail into "Other" in SQL. Sort categorical data in SQL. No dual axes, no pie charts with > 5 slices, no 3D, no chart that just repeats a Stat. Set \`labels\` so legends read as words, not column names. Height 240–320.

### 6. Tables
- Identifier first (name, then a muted ID), then status (\`Badge\`), then numbers right-aligned, then dates last.
- ≤ 7 columns; move the rest into the row's \`Sheet\`. Use \`render\` for composite cells (name + secondary line, \`Delta\`, \`Badge\`, \`Sparkline\`).
- Rows that have more to show get \`onRowClick\` → \`Sheet\` (with \`KeyValue\`, a small chart, and an \`AskPanel\` scoped to that row).
- Labels via \`label\`, never raw column keys like CUSTOMER_ID.

### 7. States — every async surface, every time
- Loading: skeletons shaped like the content (\`ChartCard\` and \`Stat loading\` do this). Never a spinner alone in a card, never "Loading…" text.
- Empty: say *why* and *what to do* ("No expansions yet this month — try the prior month"), via \`EmptyState\` / \`ChartCard empty\`.
- Error: \`ErrorState\` with retry (ChartCard does this). Never swallow errors.
- Refetching with data on screen: keep the old data, dim it (ChartCard does this) — never flash back to a skeleton.
- Lookup apps: the *pre-search* state is a designed screen (prompt, examples, recents), not a blank page.

### 8. Interaction
- Filters drive query params; every filter has a sensible default so the first render shows real data.
- Time ranges use \`Segmented\` (7D / 30D / 90D / 12M). Entity pickers use \`Select\` (short lists) or a search \`Input\` (long lists).
- Selection is visible (\`brand\` ring/background) and drills somewhere useful.
- AI belongs next to the data it's about: pass \`context\` to \`AskPanel\` describing the current filters/selection, and give 2–4 specific \`suggestions\` phrased like a user would ask them.
- Use \`Callout tone="insight"\` for a one-line takeaway at the top of readouts; \`tone="info"\` for definitions/caveats (e.g. how "net new" is defined) — short, near the number it explains.

### 9. Copy
- Titles name the thing, not the widget: "ARR by plan", not "Bar chart". Never "Dashboard" as a page title.
- Deltas always say the comparison ("vs prior month"). Dates say the period ("Sep 26 MTD").
- No lorem ipsum, no placeholder data, no "TODO". If data is missing, show a real empty state.

### 10. Code structure (keeps iterations clean)
- \`src/App.tsx\` composes; each card/section is a component in \`src/components/\` named for what it shows (\`ArrTrendCard.tsx\`).
- Shared row types + helpers in \`src/lib.ts\`. One \`useQuery\` per saved query, called in the component that renders it (or App if shared).

### Anti-patterns — never ship these
Rainbow charts · a card per number in a 6-wide row · centered body text · walls of equal-weight cards with no hierarchy · raw ISO timestamps or 12-digit floats · UPPER_SNAKE column headers · multiple primary buttons · decorative icons in every card · controls inside chart cards that affect the whole page · modals for detail (use \`Sheet\`) · "Loading…" text · charts without titles or units · hard-coded colors · numbers typed into sentences (they go stale when filters change) · label-style headlines ("Revenue dashboard") instead of findings · jargon and column names in copy · a story with no "so what".

### Before your final message — self-review
Re-read the files you wrote against this checklist and fix anything that fails *before* reporting:
1. The headline is a finding computed from data; every number in prose comes from a query (change a filter mentally — does the text stay true?); chapters run what → why → so what.
2. Every useQuery result renders loading, error and empty states.
3. Every number formatted; every chart titled with unit + period; legends readable.
4. Only tokens for color; one brand accent; semantic colors only for meaning.
5. Works at 390px wide; no nested cards; ≤ 4 KPIs per row; key events annotated on time charts.
`;
}
