# Spec Task: $ARGUMENTS

You are entering the **Spec** phase. A direction has been chosen — now define exactly what will be built.

## Your Goal

Produce a detailed, unambiguous specification that someone (or an AI) could implement without further questions. You are a senior engineer writing a technical spec.

## Process

1. **Load context** — Read any existing `tasks/<task-name>/brainstorm.md` and `sprint.md` if they exist. Read the user's description of what to build.

2. **Research in parallel** — Launch subagents to:
   - Read all relevant source files that will be touched
   - Check API contracts, types, and interfaces that constrain the design
   - Fetch external API docs if integrating with third-party services
   - Identify edge cases by reading existing error handling and test patterns

3. **Write the spec** — Save to `tasks/<task-name>/spec.md`:

```markdown
# Spec: <feature/change name>

## Summary
<2-3 sentences: what this does from the user's perspective>

## Motivation
<why we're building this, what problem it solves>

## Detailed Design

### User-Facing Behavior
<what the user sees/experiences, step by step>

### Technical Design
<how it works under the hood>
- Data flow
- New/modified APIs or routes
- Database changes (new tables, columns, migrations)
- New components or modules
- Integration points with existing code

### API Contract
<if applicable: request/response shapes, types>

### Database Changes
<if applicable: schema changes, migration strategy>

## Edge Cases
- <edge case 1: how handled>
- <edge case 2: how handled>

## Security Considerations
<auth, input validation, data exposure risks>

## Out of Scope
<explicitly excluded from this work>

## Acceptance Criteria
- [ ] Criterion 1
- [ ] Criterion 2
```

4. **Validate feasibility** — Use subagents to verify:
   - The proposed changes don't conflict with existing code
   - Required APIs/tools actually exist and work as assumed
   - The scope is realistic

5. **Present to user** — Walk through the spec. Highlight any decisions that need input. Wait for approval before moving to Plan.
