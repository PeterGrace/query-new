/**
 * The longest an agent run may last before it is aborted. Its own module so
 * code that must outlast a run (the Snowflake pool) can read it without
 * importing the run loop.
 */
export const MAX_RUNTIME_MS = 60 * 60 * 1000;

/** How often the process executing a run refreshes its runs.heartbeat_at. */
export const RUN_HEARTBEAT_MS = 10_000;
/** A heartbeat older than this (three missed beats) means no process is executing the run. */
export const RUN_HEARTBEAT_STALE_MS = 3 * RUN_HEARTBEAT_MS;
/**
 * A running run whose heartbeat is older than this lost its process (a rollout,
 * an eviction, a crash): the stale-run sweep fails it and starts the run queued
 * behind it. Longer than RUN_HEARTBEAT_STALE_MS, which a Stop acts on, because
 * no one asked here: beats held up by a busy pool must not end a live run.
 */
export const RUN_HEARTBEAT_DEAD_MS = 12 * RUN_HEARTBEAT_MS;
