# Review Task: $ARGUMENTS

You are entering the **Review** phase. Code has been written — now audit it for quality.

## Your Goal

Perform a thorough code review and produce an audit report. You are a senior engineer reviewing a PR before merge.

## Process

1. **Identify scope** — Determine what was changed:
   - If task artifacts exist, read `plan.md` and `status.md` to understand intent
   - Run `git diff main` (or appropriate base branch) to see all changes
   - List all modified, added, and deleted files

2. **Parallel review** — Launch subagents to check different dimensions simultaneously:

   **Correctness subagent**:
   - Does the code do what the spec/plan says?
   - Are there logic errors, off-by-ones, race conditions?
   - Are edge cases handled?
   - Do types flow correctly?

   **Security subagent**:
   - Input validation on system boundaries
   - SQL injection, XSS, command injection risks
   - Auth/authz gaps
   - Sensitive data exposure (logs, errors, responses)
   - OWASP Top 10 check

   **Performance subagent**:
   - N+1 queries, unnecessary re-renders, large bundle additions
   - Missing indexes on new DB queries
   - Unbounded data fetches
   - Memory leaks (event listeners, subscriptions)

   **Style & patterns subagent**:
   - Matches existing codebase conventions
   - No unnecessary abstractions or dead code
   - Consistent naming
   - Proper error handling following existing patterns

3. **Build & lint check** — Run `npm run build` and `npm run lint` to catch any issues.

4. **Write audit** — Save to `tasks/<task-name>/audit.md`:

```markdown
# Audit: <feature/change>

## Summary
<what was reviewed, overall assessment>

## Verdict: [PASS | PASS WITH NOTES | NEEDS CHANGES]

## Findings

### Critical (must fix)
- [ ] <finding with file:line reference>

### Important (should fix)
- [ ] <finding>

### Minor (nice to have)
- [ ] <finding>

### Positive Notes
- <things done well>

## Build Status
- Build: PASS/FAIL
- Lint: PASS/FAIL

## Checklist
- [ ] Matches spec/plan intent
- [ ] No security vulnerabilities
- [ ] No performance regressions
- [ ] Follows codebase patterns
- [ ] Edge cases handled
- [ ] Error handling appropriate
```

5. **Present findings** — Walk through critical and important findings. Offer to fix any issues found. If everything looks good, say so clearly.

6. **Fix if requested** — If the user approves fixes, make them and re-run the review on just the changed portions.
