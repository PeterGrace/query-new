/** Per image. Stored in Postgres (like brand assets), so kept modest. Browser-safe. */
export const PAPER_ASSET_MAX_BYTES = 5 * 1024 * 1024;
/** All of one paper's images together. */
export const PAPER_ASSETS_MAX_BYTES = 100 * 1024 * 1024;
