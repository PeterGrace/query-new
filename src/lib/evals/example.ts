// The evals.yaml example Settings → Config files offers on an empty file, and
// the format's docs. No imports: the page bundles it. example.test.ts keeps it valid.

// customerDocHref('evals-yaml'), spelled out (customer-docs.test.ts checks it).
export const EVALS_YAML_DOCS_URL = '/settings/admin/docs/evals-yaml';

export const EVALS_YAML_EXAMPLE = `# Questions your team asks, and what a good answer to each has.
cases:
  - id: revenue-last-month
    question: What was our total revenue last month?
    expect:
      kpis:
        - name: Revenue last month
          column: /revenue/i
          referenceSql: >-
            SELECT SUM(amount) AS revenue FROM finance.invoices
            WHERE invoice_month = DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '1 month'
      tools:
        mustCall: [run_sql]
    rubric: Names the month it covers and gives the total in dollars.

  - id: active-customer-definition
    question: How do we define an active customer?
    expect:
      facts: ["30 days"]
`;
