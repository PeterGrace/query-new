// get_dbt_file takes its path from the model, and the path goes into a GitHub
// contents URL sent with the installation token. Pure, so it is checked before
// any token is fetched or request is made. The configured repo is the
// boundary: any clean path in it may be read, as dbt docs cite repo-root files
// (e.g. docs/domain_context/*.md) that search_dbt_code also returns.

/** Percent-decoding rounds tried, so a double-encoded "%252e%252e" is seen as "..". */
const MAX_DECODE_ROUNDS = 3;

/**
 * Decodes only ASCII escapes (%00-%7F): every character checked below is ASCII,
 * and these never throw, so a literal "%" or a non-UTF-8 escape elsewhere can't
 * stop an encoded ".." from being seen. The URL still sends "%" as %25.
 */
const decodeAsciiEscapes = (s: string) =>
  s.replace(/%([0-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

/**
 * Why get_dbt_file refuses `path`, or null when it may read it: `..`, `.` and
 * empty segments, absolute paths, backslashes, NUL and other control
 * characters, also after percent-decoding, and lone surrogates (which
 * encodeURIComponent can't encode).
 */
export function dbtFilePathRefusal(path: string): string | null {
  if (!path.isWellFormed()) return 'it contains a lone surrogate (malformed Unicode)';
  let decoded = path;
  for (let round = 0; round < MAX_DECODE_ROUNDS; round++) {
    const next = decodeAsciiEscapes(decoded);
    if (next === decoded) break;
    decoded = next;
  }
  for (const candidate of new Set([path, decoded])) {
    // Control characters, NUL included, are never part of a dbt file name.
    if (/[\u0000-\u001f\u007f]/.test(candidate)) return 'it contains a control character';
    if (candidate.includes('\\')) return 'it contains a backslash; use "/" between directories';
    if (candidate.startsWith('/')) return 'it is absolute; pass a path relative to the repo root';
    // One trailing slash names a directory; more would leave an empty segment.
    const segments = candidate.replace(/\/$/, '').split('/');
    if (segments.includes('..')) return 'it has a ".." segment';
    if (segments.some((s) => s === '' || s === '.')) return 'it has an empty or "." segment';
  }
  return null;
}

/**
 * `repo` as the "owner/name" of a GitHub API URL, each segment encoded; throws
 * unless it is exactly two segments of word characters, "." and "-", neither
 * "." nor "..". fetch normalises dot segments (also encoded ones), so
 * "./acme" with a path of "contents/x" would read the repo acme/contents.
 * Checked here too, not only in the org config schema: GITHUB_DBT_REPO skips it.
 */
export function githubRepoUrlPath(repo: string): string {
  const segments = repo.split('/');
  if (segments.length !== 2 || segments.some((s) => !/^[\w.-]+$/.test(s) || /^\.{1,2}$/.test(s))) {
    throw new Error(`Invalid GitHub repo ${JSON.stringify(repo)}: expected "owner/name"`);
  }
  return segments.map(encodeURIComponent).join('/');
}

/** The GitHub contents API URL for `path` in `repo`, each segment encoded so "?" or "#" can't end the path. */
export function dbtContentsUrl(apiBase: string, repo: string, path: string): string {
  return `${apiBase}/repos/${githubRepoUrlPath(repo)}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
}
