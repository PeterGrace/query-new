import { describe, expect, it } from 'vitest';
import { dbtSearchQuery } from './dbt-search';

describe('dbtSearchQuery', () => {
  it('pins the search to the repo', () => {
    expect(dbtSearchQuery('acme/dbt', 'int_stripe__subscriptions')).toBe('repo:acme/dbt int_stripe__subscriptions');
  });

  it('adds a path filter', () => {
    expect(dbtSearchQuery('acme/dbt', 'ref(', 'dbt_project/models/')).toBe('repo:acme/dbt path:dbt_project/models/ ref(');
  });

  it('adds no path filter for an empty path', () => {
    expect(dbtSearchQuery('acme/dbt', 'int_x', '')).toBe('repo:acme/dbt int_x');
  });

  it('drops a repo: naming the configured repo, in any case', () => {
    expect(dbtSearchQuery('acme/dbt', 'repo:Acme/DBT int_x')).toBe('repo:acme/dbt int_x');
  });

  it('drops a repository: naming the configured repo', () => {
    expect(dbtSearchQuery('acme/dbt', 'int_x repository:acme/dbt')).toBe('repo:acme/dbt int_x');
  });

  it.each([
    ['int_x repo:other/secrets', 'repo:other/secrets'],
    ['int_x REPO:other/secrets', 'REPO:other/secrets'],
    ['org:acme password', 'org:acme'],
    ['user:someone token', 'user:someone'],
    ['owner:acme int_x', 'owner:acme'],
    ['organization:acme int_x', 'organization:acme'],
    ['enterprise:acme int_x', 'enterprise:acme'],
    ['int_x (repo:other/secrets)', 'repo:other/secrets)'],
    ['int_x "a"repo:other/secrets', 'repo:other/secrets'],
    ['int_x repo:"other/secrets"', 'repo:"other/secrets"'],
    ['int_x -repo:acme/dbt', '-repo:acme/dbt'],
    ['int_x repo:acme/dbt-fork', 'repo:acme/dbt-fork'],
  ])('refuses the scope qualifier in %j', (query, qualifier) => {
    expect(() => dbtSearchQuery('acme/dbt', query)).toThrow(
      `search_dbt_code only searches the dbt repository acme/dbt; drop ${qualifier} from the query.`,
    );
  });

  it('names every refused qualifier', () => {
    expect(() => dbtSearchQuery('acme/dbt', 'org:a user:b x')).toThrow('drop org:a, user:b from the query');
  });

  it('keeps words that only contain a qualifier name', () => {
    expect(dbtSearchQuery('acme/dbt', 'dim_user: owner_id myrepo:x')).toBe('repo:acme/dbt dim_user: owner_id myrepo:x');
  });

  it.each(['payload:owner::string', 'raw:user:email::varchar', 'x:repo:other/secrets'])(
    'keeps %j, a qualifier name after ":", as a search term',
    (query) => {
      expect(dbtSearchQuery('acme/dbt', query)).toBe(`repo:acme/dbt ${query}`);
    },
  );

  it('keeps a qualifier name with no value as a search term', () => {
    expect(dbtSearchQuery('acme/dbt', 'owner: data-team')).toBe('repo:acme/dbt owner: data-team');
  });

  it.each([
    ['x repo:', 'repo:'],
    ['repo: other/secrets', 'repo:'],
    ['x -repo:', '-repo:'],
    ['x org:', 'org:'],
    ['user: someone x', 'user:'],
    ['(repo: x)', 'repo:'],
    ['"user: x"', 'user:'],
  ])('refuses %j, a repo:, org: or user: with no value', (query, qualifier) => {
    expect(() => dbtSearchQuery('acme/dbt', query)).toThrow(`drop ${qualifier} from the query`);
  });

  it.each(['dbt-repo: x', 'source.user: x'])('keeps %j, an empty qualifier ending a hyphenated or dotted word, as a search term', (query) => {
    expect(dbtSearchQuery('acme/dbt', query)).toBe(`repo:acme/dbt ${query}`);
  });

  it('still refuses a qualifier with a value after a hyphen', () => {
    expect(() => dbtSearchQuery('acme/dbt', 'dbt-repo:other/secrets')).toThrow('drop -repo:other/secrets from the query');
  });

  it.each([
    ['int_x NOT', 'NOT'],
    ['int_x NOT repo:acme/dbt', 'NOT'],
    ['int_x AND', 'AND'],
    ['NOT', 'NOT'],
  ])('refuses %j, whose trailing operator has no term to apply to', (query, operator) => {
    expect(() => dbtSearchQuery('acme/dbt', query)).toThrow(`search_dbt_code needs a search term after ${operator}.`);
  });

  it('keeps an operator that has a term after it', () => {
    expect(dbtSearchQuery('acme/dbt', 'int_x NOT test')).toBe('repo:acme/dbt int_x NOT test');
  });

  it.each(['NOT', 'AND'])('keeps the pin ahead of a leading %s, so it applies to the term only', (operator) => {
    expect(dbtSearchQuery('acme/dbt', `${operator} int_x`)).toBe(`repo:acme/dbt ${operator} int_x`);
  });

  it.each([
    'int_x OR int_y',
    'OR int_x',
    'int_x OR',
    'OR',
    'int_x (int_y OR int_z)',
    'int_x OR(int_y)',
    'int_x OR"y"',
    '"x"OR int_y',
  ])(
    'refuses the OR in %j, which could widen the search past the pin',
    (query) => {
      expect(() => dbtSearchQuery('acme/dbt', query)).toThrow(
        "search_dbt_code can't take OR, which would widen the search past the repository; search for each term separately.",
      );
    },
  );

  it('keeps words that only contain OR as search terms', () => {
    expect(dbtSearchQuery('acme/dbt', 'ORDER_ID VENDOR OR_x')).toBe('repo:acme/dbt ORDER_ID VENDOR OR_x');
  });

  it('keeps lower-case operator words as search terms', () => {
    expect(dbtSearchQuery('acme/dbt', 'is_deleted or not')).toBe('repo:acme/dbt is_deleted or not');
  });

  it('refuses a query that is only the repo', () => {
    expect(() => dbtSearchQuery('acme/dbt', ' repo:acme/dbt ')).toThrow(
      'search_dbt_code needs a search term besides the repository.',
    );
  });

  it.each([
    ['models repo:other/secrets', 'may only contain'],
    ['models\trepo:other/secrets', 'may only contain'],
    ['"models"', 'may only contain'],
    ['models)', 'may only contain'],
    ['*', 'may only contain'],
    ['models:x', 'may only contain'],
    ['../other', '".." segment'],
    ['/models', 'absolute'],
  ])('refuses the path %j (%s)', (path, reason) => {
    expect(() => dbtSearchQuery('acme/dbt', 'int_x', path)).toThrow(reason);
  });
});
