export const MAX_APP_THUMBNAIL_LENGTH = 250_000;

/** Raster-only data URL (no SVG: it can carry script), capped in size. */
export function isValidAppThumbnail(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_APP_THUMBNAIL_LENGTH &&
    /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(value)
  );
}
