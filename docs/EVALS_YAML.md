# evals.yaml: an org's own eval cases

`evals.yaml` is the fourth org config file, next to `org.yaml`, `semantic.yaml`
and `knowledge.md`. Org admins write it in **Settings → Admin → Config files**,
where it gets the same editor, live validation (each issue at its line), review
diff, history, restore and conflict handling as the other files. It is exported
with them (`GET /api/admin/org-config`, the org export) and a pack may ship one
(`packs/<name>/evals.yaml`).

Each case is a question the org cares about, with the checks a correct answer
must pass. The agent is never shown the file. An empty file means no cases.

## Running the cases

An admin runs the latest saved file's cases (all, or a selection) in
**Settings → Admin → Evals**, which shows the run's progress, each case's
answer, SQL and grader verdicts, the run history, and what changed since each
case's latest earlier pass or fail in a completed run (or with `POST /api/admin/evals/runs`,
`{"caseIds": [...]}` optional). Each case is a normal agent run in the org, owned by the
admin who started it, two at a time, at most `settings.maxCasesPerRun` (25)
per run, one eval run per org at a time:

- **Limits.** A run is refused while the org's run limits or warehouse caps
  are reached, and each case is admitted like any other run, so eval runs
  count toward them (they stay hidden on Usage).
- **Grading.** The same graders as the repo's TypeScript eval harness
  (`npm run eval`). KPI
  `referenceSql` runs on the connection its `connection` names, else the org's
  default connection (logged in Query history as "Eval reference query"), and
  each result records the connections it ran on. A connection of another
  engine than Snowflake (BigQuery, PostgreSQL, …) runs it through that
  engine's adapter, as saved SQL runs, with the same eval deadline; saving
  evals.yaml checks it as that engine's SQL. A KPI without `connection` runs
  on the default the same way, whatever its engine, but is checked as
  Snowflake SQL whatever the default is. A save of org.yaml that moves the
  default, whatever its engine (to another connection, or to another engine
  under its id), sets `connection` on each KPI with `referenceSql` and none to
  the outgoing default, in the same save, as it pins saved SQL, so the case
  keeps grading there; like pinned saved SQL, it then keeps a save from
  dropping or retyping that connection. A KPI whose `referenceSql` isn't a
  query in the outgoing default's SQL never graded there (its adapter refused
  it) and is left without `connection`, following the new default: pinned, it
  would be checked as that engine's SQL and refuse every later save of the
  file. An evals.yaml the save itself changes (an import, a
  restore) is stored as written. The save records the pin in the audit log
  (`org_config.evals_pin`; the retention purge keeps the latest version's
  record past `retention.auditLogDays`), and a pack sync keeps the pinned
  file only while the pack still ships the file that save pinned; any other
  evals.yaml the pack ships is stored as written, the pinned file itself
  included, and from then on is the pack's own, so a later edit deleting those
  `connection` lines is stored too. The pin is only in the stored file: a
  pack author should copy that `connection` into the pack's evals.yaml, or the
  pack's next change to the file is stored as written and those KPIs follow
  the default again. Saving evals.yaml (in Config files, with **Save as
  eval**, by import or by restoring a version) refuses a case whose
  `connection` the org.yaml it is saved with doesn't have or has disabled,
  naming the case and the connection; a case that already named it in the
  saved version isn't refused. A pack sync saves such a case and logs a
  warning naming it. A case whose `connection` is unknown,
  disabled or can't be reached when it runs is **errored** with the reason, and
  the rest of the run goes on. The judge uses `settings.judgeModel` when it is one
  of the org's `llm.models`, else `llm.judgeModel`. A case no check could
  score (a rubric-only case without a judge, a KPI without a warehouse) is
  **not graded**, not failed. A KPI whose reference SQL can't run (no default
  connection for it) is skipped alone, and one whose query fails (or returns no
  number) is marked errored alone, with the reason; the other KPIs still grade.
  Such a case never passes: it is **not graded** when every graded check
  passed, else **failed**, and **errored** when every KPI's query failed. A case
  whose agent run fails, or that a limit refuses, is **errored**. The run's score is the weighted mean of its passed
  and failed cases.
- **No side effects.** Eval runs write no memories (no session memory, and the
  memory tool can only read), and their chats stay out of history.
- **Connections stay.** While a case's KPI names a connection, a save of
  org.yaml that drops it, disables it or changes its engine is refused, naming the cases,
  as it is for saved SQL on it: the reference SQL is written for that engine.
  Point the cases at another connection first. A save of org.yaml that adds
  the connection a case names, or makes it read SQL another way (a MySQL
  connection made MariaDB), is refused when that case's reference SQL isn't a
  single read-only query in its dialect, naming the case: rewrite the SQL or
  change its connection first.
- **Results.** `GET /api/admin/evals/runs` lists the runs,
  `GET /api/admin/evals/runs/<id>` has each case's grades, answer and SQL, and
  `POST /api/admin/evals/runs/<id>/cancel` cancels one. Starts and cancels are
  in the audit log (`eval_run.start`, `eval_run.cancel`). Runs, and their
  cases' chats, are kept as long as query history (`retention.queryHistoryDays`).

An admin can also start a case from an answer in chat: **Save as eval** in the
answer's menu drafts one from the question that started the run, ending with
any messages sent into the run while it worked (and, if chosen, the chat
before it), the figures the answer shows that match its query
results, and `mustCall: [run_sql]` when it queried the warehouse. Each
figure is checked either against its value today, which goes stale as the data
changes, or against the SQL that produced it (`referenceSql`), re-run at grade
time. The draft's YAML is editable and checked live; saving adds it to the end
of `evals.yaml` through the same review and conflict handling. Figures can only
be matched for about a week after the run, while its tool results are kept.

## Scheduled runs and regression notices

With `settings.schedule: { nightly: true }` the org gets one **scheduled** run
a day of every case (up to `maxCasesPerRun`), from `settings.schedule.hourUtc`
(default 4, i.e. 04:00 UTC) on. The scheduler looks once an hour, so a run
that can't start at its hour (the app restarting, a manual run still going) is
started on a later hour of the same UTC day. It runs as the org's earliest
active owner (else its earliest active admin), like a manual run, so the same
limits apply. A scheduled run that is refused (a limit or warehouse cap, no
LLM, no admin) is recorded as a **failed** scheduled run with the reason and
not retried that day. A suspended or deleted org gets none. The schedule lives
in `evals.yaml` rather than `org.yaml` because it belongs to the cases: it
runs what this file holds, and saving the file is what turns it on or off.

When a scheduled run completes, a case that **fails or errors** now and
**passed** the last time an earlier completed run graded it (an errored or
not-graded result in between is looked past; the harness's runs are
never compared) is a regression, the same as the Evals page's newly failing.
A case whose every KPI's reference query failed is errored too, whether the
SQL, a timeout or the warehouse was at fault, so it is notified as well. The org's active admins get one in-app notification per run
listing them, opening the run on the Evals page. With
`settings.notifySlackChannel` and the org's Slack app set up
(`integrations.slack`), the same summary is posted to that channel; the app
must be in it. Each run is notified once.

The runs list (`GET /api/admin/evals/runs`) carries each run's `trigger`
(`manual`, `scheduled` or `harness`) and, for a harness run, its `pack`.
`harness` runs appear only in the deployment's own org: they are runs of the
TypeScript harness, `npm run eval` (see [EVALS.md](EVALS.md)), read-only, with
no `configVersion`.

## Example

```yaml
settings:
  judgeModel: claude-sonnet-5-5   # optional; must be one of org.yaml's llm.models
  maxCasesPerRun: 10              # optional; 1 to 25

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

  - id: arr-follow-up
    history:
      - { role: user, content: We report ARR in USD. }
      - { role: assistant, content: "Understood, USD it is." }
    question: And what was ARR at the end of Q3?
    expect:
      facts: [Q3]
      kpis:
        - { name: ARR, column: ARR_USD, value: 1200000, tolerance: 0.02 }
    weight: 2
    passThreshold: 0.8
```

## Fields

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `settings.judgeModel` | model id | the org's default | The LLM judge's model. Checked against `llm.models` when a run starts. |
| `settings.maxCasesPerRun` | 1–25 | 25 | The most cases one run takes. |
| `settings.schedule.nightly` | `true` / `false` | required in `schedule` | `true`: a scheduled run each UTC day. |
| `settings.schedule.hourUtc` | 0–23 | `4` | The UTC hour it starts from. |
| `settings.notifySlackChannel` | Slack channel ID or `#name` | none | Where a scheduled run's newly failing cases are posted. Admins are told in the app either way. |
| `cases[]` | list, at most 200 | `[]` | |
| `cases[].id` | slug | required | Lowercase letters, digits, `-` and `_`; unique in the file. Results are tracked by it. |
| `cases[].question` | text, at most 4,000 characters | required | What the agent is asked. |
| `cases[].history` | list of `{role: user\|assistant, content}`, at most 20 | none | Earlier turns of the conversation, before the question. |
| `cases[].expect.facts` | list of text | none | Each must appear in the answer (a plain substring). |
| `cases[].expect.kpis[]` | list, at most 10 | none | Figures checked against the run's own query results, not its prose. |
| `…kpis[].name` | text | required | What the figure is, for the report. |
| `…kpis[].column` | column name or `"/regex/flags"` | required | The result column holding the figure. A name matches exactly, in any case. |
| `…kpis[].value` | number | | The expected value. Exactly one of `value` and `referenceSql`. |
| `…kpis[].referenceSql` | read-only SQL | | Run at grade time; the first row's column matching `column` (else its first column) is the expected value, so it never goes stale as the data changes. Must be a single `SELECT` / `WITH`, in the SQL of the connection it runs on. |
| `…kpis[].connection` | connection id | the default connection | The org connection `referenceSql` runs on (Settings → Databases): one org.yaml has, enabled. Only with `referenceSql`. Set to the outgoing default when a save moves the default. |
| `…kpis[].tolerance` | 0–1 | `0.01` | Relative: `0.01` accepts within 1%. |
| `cases[].expect.tools.mustCall` | list of tool names | none | Each must be called at least once. `query_snowflake`, the SQL tool's old name, still means `run_sql` here and in `mustNotCall`. |
| `cases[].expect.tools.mustNotCall` | list of tool names | none | None may be called. |
| `cases[].expect.tools.sqlMustMatch` | list of regexes | none | Each must match the SQL of at least one query the run made. `"/pattern/flags"` or a bare pattern. |
| `cases[].rubric` | text | none | What the LLM judge grades the answer on. |
| `cases[].weight` | number > 0 | `1` | The case's weight in the run's score. |
| `cases[].passThreshold` | 0–1 | `0.7` | The case fails below this score. |

Every case needs at least one check: `expect.facts`, `expect.kpis`,
`expect.tools` or `rubric`. Unknown keys are errors (usually typos). Regexes
must compile and may use only the `i`, `m`, `s` and `u` flags.

## How it differs from the TypeScript eval packs

A repo eval pack's suite (`packs/<pack>/evals/cases/*.eval.ts`, run by `npm run
eval`, see [EVALS.md](EVALS.md)) is unchanged. Its
`EvalCase` objects can hold RegExps and functions, cover the dashboard and
builder modes, and run against the deployment's org. `evals.yaml` is the
serializable subset of that format, analytics mode only:

| evals.yaml | `EvalCase` (`evals/harness/types.ts`) |
| --- | --- |
| `question` | `prompt` (`mode: 'analytics'`) |
| `expect.facts` | `expectedFacts` (substrings only) |
| `expect.kpis[].column` | `expectKpis[].column`, as a RegExp |
| `expect.kpis[].referenceSql` | `expectKpis[].referenceSql.sql`, with no `extract`: the first row's column matching `column`, else its first column |
| `expect.kpis[].connection` | `expectKpis[].referenceSql.connection` (the TypeScript harness runs on one warehouse: it skips a KPI that names one, grades the rest, and reports the case partial, never passed) |
| `expect.kpis[].tolerance` | `expectKpis[].tolerance.rel` |
| `expect.tools` | `expectTools` (no `before` ordering) |
| `rubric` | `judgeRubric` |

The mapping lives in `src/lib/evals/case-schema.ts`, the schema both the
config validation and the runner use.
