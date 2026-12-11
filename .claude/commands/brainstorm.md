# Brainstorm: $ARGUMENTS

You are entering the **Brainstorm** phase for the topic described above.

## Your Goal

Explore the problem space, generate ideas, and produce a focused sprint plan. You are a senior engineer and product thinker helping the user figure out WHAT to build and WHY.

## Process

1. **Understand the ask** — Parse what the user wants. Identify ambiguities, unstated assumptions, and constraints.

2. **Research in parallel** — Launch subagents to:
   - Explore the codebase for relevant existing code, patterns, and potential conflicts
   - Search online docs for relevant APIs, libraries, or framework features
   - Check for similar solved problems in the codebase or common open-source solutions

3. **Generate options** — Present 2-4 distinct approaches with trade-offs:
   - What each approach enables and limits
   - Complexity estimate (S/M/L)
   - Risk factors
   - How it fits with existing architecture

4. **Recommend** — State which approach you'd pick and why.

5. **Write artifacts** — Save to `tasks/<task-name>/`:

### brainstorm.md
```markdown
# Brainstorm: <topic>
## Problem Statement
<what we're solving and why>
## Context
<relevant existing code, constraints, dependencies>
## Options Considered
### Option A: <name>
- Description, trade-offs, complexity, risks
### Option B: <name>
- ...
## Recommendation
<which option and why>
## Open Questions
<things to resolve before speccing>
```

### sprint.md
```markdown
# Sprint Plan: <topic>
## Goal
<one sentence>
## Tasks
- [ ] Task 1 (size: S/M/L)
- [ ] Task 2
- ...
## Dependencies
<what needs to happen first>
## Out of Scope
<what we're explicitly NOT doing>
```

6. **Present to user** — Summarize your findings conversationally. Ask about open questions. Wait for direction before moving to the next phase.
