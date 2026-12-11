## Why

<!-- The problem this solves. Link the issue: Fixes #123 -->

## How I verified it

<!-- Tests added or run, manual steps, screenshots for UI changes. -->

## Checklist

- [ ] One change, with an issue agreed first if it's large
- [ ] Every commit is signed off (`git commit -s`, see CONTRIBUTING.md)
- [ ] `npm run typecheck` and `npm test` pass (or `fork-ci` is green on my fork)
- [ ] `node scripts/lint-changed.mjs origin/main HEAD` passes (what CI's lint runs, including new findings from the four warn-level `react-hooks` rules; `fork-ci` doesn't lint)
- [ ] A schema change commits its migration and snapshot (`npm run db:generate`, `npm run db:check`)
- [ ] Docs updated where behavior changes
- [ ] No secrets, credentials or company data
