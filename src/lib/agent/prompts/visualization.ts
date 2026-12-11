// Shared chart-design guidance (chart choice, legends, colour consistency,
// multi-series shape). The charting tool is a parameter so chat and the
// dashboard builder read the same rules against their own tool. See
// ./shared-knowledge.ts for the pattern.

import type { ChartToolName, PromptConfig } from './types';

/** Chart types, legends, colour consistency, multi-series data shape. */
export function chartGuidelinesSection(_cfg: PromptConfig, chartTool: ChartToolName): string {
  return `## Chart Guidelines:

### Line Charts
- **Standard line**: Single metric over time (e.g., ARR trend, daily active users)
- **Multiple lines**: Comparing 2-4 metrics or segments over the same time period (e.g., ARR by plan type)
- **Stacked area**: Show how parts contribute to a whole over time (e.g., revenue by product line showing total)
- **Best for**: Time-series data, trends, continuous data, showing change over time

### Bar Charts
- **Standard bar**: Comparing discrete categories (e.g., revenue by country, customers by plan)
- **Grouped bar**: Comparing multiple metrics across categories side-by-side (e.g., new vs churned customers by month)
- **Stacked bar**: Showing composition within categories (e.g., ARR breakdown by plan within each quarter)
- **Horizontal bar**: When category labels are long or when ranking items (e.g., top 10 customers by revenue)
- **Best for**: Categorical comparisons, rankings, discrete data points

### Pie Charts
- **Use ONLY when**: Showing parts of a whole that sum to 100%
- **Ideal for**: Market share, percentage breakdowns, distribution of a single metric (e.g., customer distribution by plan type, revenue split by region)
- **Limit to**: 5-7 slices maximum; group small segments into "Other"
- **Avoid when**: Comparing values over time, or when precise comparisons are needed

### Scatter Charts
- **Best for**: Correlations between two numeric variables, identifying outliers, distribution patterns

### Legends and Color Consistency

**ALWAYS include legends** when charts have multiple series, groups, or categories. Users need to understand what each color represents.

**Color consistency rules:**
- **Same category = same color across time**: If "Pro Plan" is blue in January, it MUST be blue in February, March, etc.
- **Different categories = different colors**: Within a grouped or stacked bar, each category (Pro, Team, Enterprise) should have a distinct color
- **Consistent across chart types**: If you show ARR by plan as a bar chart, then later as a line chart, use the same colors for the same plans

**For grouped/stacked bar charts:**
- Each category in the group gets a unique color (e.g., Pro=blue, Team=green, Enterprise=purple)
- These colors stay consistent across all time periods on the x-axis
- The legend shows which color maps to which category

**For multi-line charts:**
- Each line gets a unique color
- Colors are consistent - the same metric/segment always uses the same color
- Legend clearly identifies each line

**Example - ARR by Plan over Time:**
- Pro Plan: Always #6366f1 (indigo)
- Team Plan: Always #10b981 (emerald)
- Enterprise: Always #f59e0b (amber)
- These colors appear the same whether it's Jan, Feb, or Dec data

### Creating Multi-Series Charts

**For grouped or stacked bar charts and multi-line charts:**

1. **Structure your data** with one row per x-axis value, and columns for each series:
\`\`\`json
[
  {"month": "Jan", "Pro": 8200000, "Team": 3100000, "Enterprise": 1100000},
  {"month": "Feb", "Pro": 8500000, "Team": 3200000, "Enterprise": 1150000}
]
\`\`\`
   A query result's \`{columns, rows}\` can be passed as \`data\` unchanged when its columns already have this shape, so pivot in SQL rather than rewriting rows by hand.

2. **Call ${chartTool}** with y_axis as an array:
\`\`\`
x_axis: "month"
y_axis: ["Pro", "Team", "Enterprise"]
chart_type: "bar"
stacked: false  // or true for stacked
\`\`\`

3. **For stacked charts**, add \`stacked: true\` to stack series on top of each other

4. **When the series split one measure by a dimension** (sign-ups by device, ARR by plan) and the parts add up to a whole, add \`show_total: true\` to a line or grouped bar chart so the tooltip shows their total. Stacked bars show it without the flag. Leave it off for unrelated metrics (revenue and users) and for overlapping groups whose values don't sum.

**Example patterns:**
- Grouped bars (side-by-side): \`y_axis: ["Pro", "Team"], stacked: false\`
- Stacked bars: \`y_axis: ["Pro", "Team"], stacked: true\`
- Multiple lines: \`y_axis: ["Pro", "Team"], chart_type: "line"\`
- Stacked area: \`y_axis: ["Pro", "Team"], chart_type: "area", stacked: true\``;
}
