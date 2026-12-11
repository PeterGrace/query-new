// Starting points for a new paper (the "New paper" menu). Markdown, so they
// read the same to people and to the agent.

export interface PaperTemplate {
  id: string;
  name: string;
  description: string;
  title: string;
  markdown: string;
}

export const PAPER_TEMPLATES: readonly PaperTemplate[] = [
  {
    id: 'blank',
    name: 'Blank',
    description: 'An empty page.',
    title: 'Untitled',
    markdown: '',
  },
  {
    id: 'analysis',
    name: 'Analysis write-up',
    description: 'Question, answer, evidence and caveats.',
    title: 'Analysis: ',
    markdown: `## Question

What are we trying to learn, and why now?

## Answer

One paragraph a busy reader can stop after.

## Evidence

Ask query to add the charts and tables behind the answer.

## Caveats

- Data gaps, definitions, and what this does not show.

## Next steps

- [ ] Owner: action
`,
  },
  {
    id: 'weekly-review',
    name: 'Weekly business review',
    description: 'Headline metrics, what moved, and why.',
    title: 'Weekly business review',
    markdown: `## Headlines

Ask query: "Add KPI tiles for this week vs last week."

## What moved

## Why

## Risks and asks
`,
  },
  {
    id: 'experiment',
    name: 'Experiment readout',
    description: 'Hypothesis, design, results and decision.',
    title: 'Experiment readout: ',
    markdown: `## Hypothesis

## Design

- Population:
- Variants:
- Primary metric:
- Dates:

## Results

## Decision
`,
  },
];

export function paperTemplate(id: string): PaperTemplate | null {
  return PAPER_TEMPLATES.find((t) => t.id === id) ?? null;
}
