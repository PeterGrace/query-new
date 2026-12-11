import { describe, expect, it } from 'vitest';
import { dbtContentsUrl, dbtFilePathRefusal, githubRepoUrlPath } from './dbt-path';

describe('dbtFilePathRefusal', () => {
  it.each([
    ['../secrets.yml', '".." segment'],
    ['models/../../other.sql', '".." segment'],
    ['models/..', '".." segment'],
    ['/etc/passwd', 'absolute'],
    ['models\\a.sql', 'backslash'],
    ['..\\a.sql', 'backslash'],
    ['models/a.sql\u0000.txt', 'control character'],
    ['%2e%2e/secrets.yml', '".." segment'],
    ['models/%2E%2E/%2e%2e/x.sql', '".." segment'],
    ['%252e%252e/secrets.yml', '".." segment'],
    ['%2fetc/passwd', 'absolute'],
    ['models%5ca.sql', 'backslash'],
    ['models/a%00.sql', 'control character'],
    ['%2e%2e/100%_coverage.md', '".." segment'],
    ['%2e%2e%2f%zz.md', '".." segment'],
    ['%2e%2e/caf%e9.md', '".." segment'],
    ['', 'empty'],
    ['models//a.sql', 'empty'],
    ['models//', 'empty'],
    ['./models/a.sql', '"." segment'],
    ['dbt_project/\uD800', 'lone surrogate'],
    ['dbt_project/a\uDC00.sql', 'lone surrogate'],
  ])('refuses %j (%s)', (path, reason) => {
    expect(dbtFilePathRefusal(path)).toContain(reason);
  });

  it('allows a clean path under the dbt project', () => {
    expect(dbtFilePathRefusal('dbt_project/models/marts/dim_customers.sql')).toBeNull();
  });

  it('allows a clean path outside the dbt project, at the repo root', () => {
    expect(dbtFilePathRefusal('docs/domain_context/turn_sessionization.md')).toBeNull();
  });

  it('allows a directory with a trailing slash', () => {
    expect(dbtFilePathRefusal('dbt_project/models/')).toBeNull();
  });

  it('allows a literal "%" that is not a percent-escape', () => {
    expect(dbtFilePathRefusal('docs/100%_coverage.md')).toBeNull();
  });

  it('allows a percent-escape that is not valid UTF-8', () => {
    expect(dbtFilePathRefusal('docs/caf%e9.md')).toBeNull();
  });

  it('allows a well-formed surrogate pair', () => {
    expect(dbtFilePathRefusal('docs/\uD83D\uDE00.md')).toBeNull();
  });
});

describe('dbtContentsUrl', () => {
  it('encodes each segment, so "?" and "#" stay in the path', () => {
    expect(dbtContentsUrl('https://api.github.com', 'acme/dbt', 'models/a b?ref=main#x.sql')).toBe(
      'https://api.github.com/repos/acme/dbt/contents/models/a%20b%3Fref%3Dmain%23x.sql',
    );
  });

  it('never reaches another repo than the one named', () => {
    for (const repo of ['acme/web', 'acme/my.repo', 'acme/.github', 'acme/..web']) {
      const url = new URL(dbtContentsUrl('https://api.github.com', repo, 'contents/README.md'));
      expect(url.pathname, repo).toBe(`/repos/${repo}/contents/contents/README.md`);
    }
    for (const repo of ['./acme', 'acme/..', '../x', 'a/.', '../..', 'acme', 'acme/web/x', 'acme/w?x', 'acme/w#x', 'acme%2f..']) {
      expect(() => dbtContentsUrl('https://api.github.com', repo, 'contents/README.md'), repo).toThrow(
        `Invalid GitHub repo ${JSON.stringify(repo)}: expected "owner/name"`,
      );
    }
  });
});

describe('githubRepoUrlPath', () => {
  it('takes "owner/name" with dotted names but no dot-only segment', () => {
    expect(githubRepoUrlPath('acme/.github')).toBe('acme/.github');
    expect(githubRepoUrlPath('my-org/my.repo_2')).toBe('my-org/my.repo_2');
    for (const repo of ['./acme', 'acme/..', '../x', 'a/.', '.././x', '', '/', 'acme/']) {
      expect(() => githubRepoUrlPath(repo), repo).toThrow('expected "owner/name"');
    }
  });
});
