// search_dbt_code takes its query and path from the model, and they go into a
// GitHub code search sent with the installation token. GitHub ORs repeated
// repo: qualifiers, so a repo:, org: or user: in the query would widen the
// search past the configured repo to whatever else the token can read. Pure,
// so it is checked before any token is fetched or request is made.
//
// The pin goes first: a NOT negates the term after it, so a query ending in a
// bare NOT would negate a pin appended after it and search every other repo.
// OR is refused outright: it binds looser than the implicit AND joining the
// pin to the term, so "repo:X a OR b" can read as (repo:X a) OR b.

import { dbtFilePathRefusal } from './dbt-path';

// \b, not a space, before the name: GitHub also reads a qualifier after "(" or
// a quote. -repo: is matched too. Not after ":", as in a Snowflake variant path
// (payload:owner::string), which GitHub doesn't read as a qualifier. The value is a
// quoted phrase or runs to the next space, and may be empty.
const SCOPE_QUALIFIER = /(?<!:)(-?)\b(repo|repository|org|organization|user|owner|enterprise):("[^"]*"?|\S*)/gi;

// Refused even with no value (as #412's guard did), in case GitHub reads the
// next word as their value; other names with no value stay search terms.
const SCOPE_EVEN_EMPTY = /^(repo|org|user)$/i;

// An empty one ending a hyphenated or dotted word (dbt-repo:, source.user:)
// stays a search term: \b fires after "-" or ".", but GitHub reads a
// qualifier only at the start of a word.
const MID_WORD = /[:\w.-]/;

// GitHub reads boolean operators in upper case only, as a word of their own
// (also next to a "(", ")" or quote).
const OR_OPERATOR = /(?<=^|[\s()"])OR(?=$|[\s()"])/;

// A NOT or AND with no term after it.
const TRAILING_OPERATOR = /(^|\s)(NOT|AND)$/;

// A directory path: no space, quote, "(", "*" or ":" that GitHub could read as
// syntax.
const PATH_CHARS = /^[\w./-]+$/;

/** How a search refusal names the calling tool and the repository it searches. */
export interface SearchScope {
  tool: string;
  repoLabel: string;
}

const DBT_SEARCH: SearchScope = { tool: 'search_dbt_code', repoLabel: 'the dbt repository' };

/**
 * The GitHub code search `q` for `query` in `repo`, optionally under `path`.
 * A repo: naming the configured repo is dropped, as the search is pinned to it
 * anyway; any other scope qualifier is refused, as is an OR, a query ending in
 * a bare NOT or AND, and a path with characters other than letters, digits,
 * "_", ".", "/" and "-" or that get_dbt_file would refuse.
 */
export function dbtSearchQuery(repo: string, query: string, path?: string, { tool, repoLabel }: SearchScope = DBT_SEARCH): string {
  const foreign: string[] = [];
  const term = query
    .replace(SCOPE_QUALIFIER, (qualifier, negated: string, name: string, value: string, offset: number, input: string) => {
      if (!value && (!SCOPE_EVEN_EMPTY.test(name) || MID_WORD.test(input[offset - 1] ?? ''))) return qualifier;
      const pinned = !negated && /^repo(sitory)?$/i.test(name) && value.toLowerCase() === repo.toLowerCase();
      if (!pinned) foreign.push(qualifier);
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
  if (foreign.length > 0) {
    throw new Error(
      `${tool} only searches ${repoLabel} ${repo}; drop ${foreign.join(', ')} from the query.`,
    );
  }
  if (!term) throw new Error(`${tool} needs a search term besides the repository.`);
  if (OR_OPERATOR.test(term)) {
    throw new Error(`${tool} can't take OR, which would widen the search past the repository; search for each term separately.`);
  }
  const operator = term.match(TRAILING_OPERATOR)?.[2];
  if (operator) throw new Error(`${tool} needs a search term after ${operator}.`);
  if (path === undefined || path === '') return `repo:${repo} ${term}`;
  const refusal = PATH_CHARS.test(path)
    ? dbtFilePathRefusal(path)
    : 'it may only contain letters, digits, "_", ".", "/" and "-"';
  if (refusal) throw new Error(`${tool} can't search under ${JSON.stringify(path)}: ${refusal}.`);
  return `repo:${repo} path:${path} ${term}`;
}
