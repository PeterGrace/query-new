# Implement Task: $ARGUMENTS

You are entering the **Implement** phase. The plan is ready — now write the code.

## Your Goal

Execute the implementation plan phase by phase, updating status as you go. Write production-quality code that follows existing codebase patterns.

## Process

1. **Load context** — Read all task artifacts, especially `plan.md`, `implementation-notes.md`, and `decisions.md`. Understand the full picture before writing any code.

2. **Execute phase by phase** — For each phase in the plan:

   a. **Announce** — Tell the user which phase you're starting and what it involves.

   b. **Read first** — Re-read every file you're about to modify. Check current state — it may have changed.

   c. **Implement** — Write the code. Follow patterns from `implementation-notes.md`. Use subagents for independent pieces that can be done in parallel (e.g., separate files, tests).

   d. **Validate** — After each phase:
      - Run `npm run build` to check for compilation errors
      - Run `npm run lint` to catch style issues
      - Run relevant tests if they exist
      - Fix any issues before moving on

   e. **Update status** — Update `tasks/<task-name>/status.md`:
   ```markdown
   ## Current Phase: Implement
   ## Progress
   - [x] Phase 1: <name> — completed
   - [ ] Phase 2: <name> — in progress
   ```

3. **Handle problems** — If something doesn't work as planned:
   - Don't force it. Stop and reassess.
   - Update `implementation-notes.md` with what you learned.
   - Adjust the plan if needed and tell the user why.

4. **After all phases complete** — Automatically proceed to Review phase:
   - Update status to show implementation complete
   - Run a full build + lint check
   - Begin review (or ask user if they want to review first)

## Code Quality Rules

- Match existing code style exactly (indentation, naming, patterns)
- Don't add unnecessary abstractions, comments, or error handling
- Don't refactor code outside the plan's scope
- Keep changes minimal and focused
- Test at system boundaries, not internal functions
