# Plan Task: $ARGUMENTS

You are entering the **Plan** phase. The spec is defined — now design the implementation strategy.

## Your Goal

Produce a step-by-step implementation plan that breaks the work into safe, testable increments. You are a senior architect designing the build order.

## Process

1. **Load context** — Read existing task artifacts (`brainstorm.md`, `sprint.md`, `spec.md`). Read the spec carefully.

2. **Deep codebase research** — Launch subagents in parallel to:
   - Read every file that will be created or modified
   - Understand the dependency graph between affected modules
   - Identify existing patterns to follow (naming, structure, error handling)
   - Check for tests that need updating
   - Review recent git history on affected files for context

3. **Write artifacts** — Save to `tasks/<task-name>/`:

### plan.md
```markdown
# Implementation Plan: <feature>

## Overview
<brief summary of what we're building and the approach>

## Implementation Phases

### Phase 1: <name>
**Goal**: <what this phase achieves>
**Files**:
- `path/to/file.ts` — <what changes>
- `path/to/new-file.ts` — <new, purpose>

**Steps**:
1. <specific step>
2. <specific step>

**Validation**: <how to verify this phase works>

### Phase 2: <name>
...

## Build Order Rationale
<why this order — dependencies, risk reduction, testability>
```

### decisions.md
```markdown
# Decisions: <feature>

## Decision 1: <topic>
- **Choice**: <what we chose>
- **Alternatives**: <what we considered>
- **Rationale**: <why this choice>

## Decision 2: ...
```

### implementation-notes.md
```markdown
# Implementation Notes: <feature>

## Patterns to Follow
- <existing pattern in codebase to match>

## Gotchas
- <things to watch out for>

## Dependencies
- <packages, APIs, or code that must exist first>

## Files to Reference
- `path/to/file.ts` — <why it's relevant>
```

### status.md
```markdown
# Status: <feature>
## Current Phase: Plan (complete)
## Progress
- [x] Brainstorm (if done)
- [x] Spec (if done)
- [x] Plan
- [ ] Implement
- [ ] Review
## Next Step
Phase 1 of implementation: <description>
```

4. **Present to user** — Walk through the plan. Highlight key decisions and the rationale. Flag any risks. Ask for approval before implementing.
