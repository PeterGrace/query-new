/**
 * Shared label limits — no server-only imports, so both API routes and client
 * components can enforce (and display) the same numbers without drifting.
 */

/** Longest a label name may be. Keeps chips readable and indexes small. */
export const MAX_LABEL_NAME_LENGTH = 20;

/** Most labels a single conversation or dashboard may carry at once. */
export const MAX_LABELS_PER_TARGET = 5;
