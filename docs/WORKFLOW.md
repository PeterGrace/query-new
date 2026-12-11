# Workflow: Automatic Phase Detection

When a user makes a request, assess which workflow phase is appropriate and drive it automatically. Do NOT wait for the user to invoke a specific command — recognize the intent and act.

## Phase Detection Rules

Evaluate the user's request against these criteria (in order):

1. **Brainstorm** — User describes a vague idea, goal, or problem without a clear solution.
   - Output: `tasks/<task-name>/brainstorm.md`, `tasks/<task-name>/sprint.md`
   - Use subagents to research the codebase, online docs, and API references in parallel

2. **Spec** — There's a clear feature/change identified but no detailed requirements.
   - Output: `tasks/<task-name>/spec.md`
   - Use subagents to validate feasibility against the codebase

3. **Plan** — A spec exists (or the request is specific enough to skip spec). Need to design the implementation.
   - Output: `tasks/<task-name>/plan.md`, `tasks/<task-name>/decisions.md`, `tasks/<task-name>/implementation-notes.md`, `tasks/<task-name>/status.md`
   - Use subagents to research patterns, check dependencies, read relevant code

4. **Implement** — A plan exists (or task is small/clear enough).
   - Output: code changes, update `tasks/<task-name>/status.md` per phase
   - Use subagents for parallel implementation of independent pieces
   - For small, obvious changes: skip directly to implementation

5. **Review** — Code has been written (by you or the user).
   - Output: `tasks/<task-name>/audit.md`
   - Use subagents to check different quality dimensions in parallel

## Skip-Phase Logic

Not every request needs all 5 phases:
- **Bug fix with clear repro** → Jump to Implement, then Review
- **"Add a button that does X"** → Jump to Plan (or Implement if trivial), then Review
- **"We need to rethink our auth system"** → Start at Brainstorm
- **"Here's my spec, build it"** → Start at Plan or Implement
- **After completing implementation** → Automatically proceed to Review

Always tell the user which phase you're in and why. If you're skipping phases, briefly explain.

## Task Directory Structure

All task artifacts go in `tasks/<task-name>/` where `<task-name>` is a short kebab-case identifier.

## Subagent Strategy

Use expert subagents aggressively for parallel research:
- **Codebase exploration**: Find relevant files, understand patterns, check for conflicts
- **Documentation**: Fetch API docs, library docs, framework guides
- **Validation**: Type-check, lint, build in parallel
- **Review dimensions**: Security, performance, correctness, style — each as a separate subagent

## Status Tracking

`status.md` tracks progress through implementation:

```markdown
# Status: <task-name>
## Current Phase: [Brainstorm|Spec|Plan|Implement|Review]
## Progress
- [x] Phase completed
- [ ] Phase in progress
## Notes
<anything relevant to resuming this task>
```

Update `status.md` at each phase transition so future conversations can pick up where things left off.
