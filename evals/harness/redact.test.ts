import { describe, expect, it } from 'vitest';
import { JSON_TEXT_QUOTED_TOO_DEEP, JSON_TEXT_TOO_DEEP, JSON_TEXT_TOO_LARGE, REDACTED, redactSecrets, redactText, secretsFromEnv } from './redact';

describe('redactText', () => {
  it.each([
    ['an Anthropic key', 'key sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWx-123 in the log', 'key [redacted] in the log'],
    ['an OpenAI-style key', 'OPENAI sk-proj-abcdefghijklmnopqrstuvwxyz012345', 'OPENAI [redacted]'],
    ['an AWS access key id', 'id AKIAIOSFODNN7EXAMPLE used', 'id [redacted] used'],
    ['a GitHub token', 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789AB', 'token [redacted]'],
    ['a Slack token', 'xoxb-1234567890-abcdefghij', '[redacted]'],
    ['a Linear key', 'lin_api_abcdefghijklmnopqrstuvwxyz0123456789', '[redacted]'],
    ['a JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', '[redacted]'],
    ['a bearer header', 'Authorization: Bearer abcdefghijklmnop.qrstuv', 'Authorization: Bearer [redacted]'],
  ])('replaces %s', (_kind, input, expected) => {
    expect(redactText(input)).toBe(expected);
  });

  it('keeps the scheme and host of a connection string and drops its credentials', () => {
    expect(redactText('connect to postgresql://app:s3cr3t-pw@db.internal:5432/app now')).toBe(
      'connect to postgresql://[redacted]@db.internal:5432/app now',
    );
  });

  it('replaces the value of a prefixed credential assignment', () => {
    expect(redactText('SNOWFLAKE_PASSWORD=hunter2hunter2 next')).toBe('SNOWFLAKE_PASSWORD=[redacted] next');
  });

  it('replaces the quoted value of a credential key', () => {
    expect(redactText('api_key: "abc123def456"')).toBe('api_key: "[redacted]"');
  });

  it('replaces a cookie quoted as JSON text', () => {
    expect(redactText('{"cookie":"abc123def"}')).toBe('{"cookie":"[redacted]"}');
  });

  it('keeps a token count under a singular token key', () => {
    expect(redactText('max_token: 128000')).toBe('max_token: 128000');
  });

  it('still replaces a token value that starts with digits', () => {
    expect(redactText('token=123456abcdef')).toBe('token=[redacted]');
  });

  it('replaces a PEM private key block', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\nkqhkiG9w0BAQEF\n-----END PRIVATE KEY-----';
    expect(redactText(`key:\n${pem}\nend`)).toBe('key:\n[redacted]\nend');
  });

  it('replaces exact secret values wherever they appear', () => {
    expect(redactText('the warehouse said: bad login for Xy9#plain-secret!', ['Xy9#plain-secret!'])).toBe(
      'the warehouse said: bad login for [redacted]',
    );
  });

  it('leaves SQL, model ids and token counts alone', () => {
    const text = 'SELECT SUM(arr) FROM prod.marts.fct_subscriptions WHERE plan = \'pro\' -- claude-opus-5-5, max_tokens: 128000';
    expect(redactText(text)).toBe(text);
  });

  it('replaces a bare token query parameter and keeps the rest of the URL', () => {
    expect(redactText('GET https://api.example.com/v1/export?token=abc123def456&page=2')).toBe(
      'GET https://api.example.com/v1/export?token=[redacted]&page=2',
    );
  });

  it('replaces the signature and session token of a presigned S3 URL', () => {
    expect(redactText('s3?X-Amz-Security-Token=FwoGZXIvYXdzEJr0123&X-Amz-Signature=9f8e7d6c5b4a3210')).toBe(
      's3?X-Amz-Security-Token=[redacted]&X-Amz-Signature=[redacted]',
    );
  });

  it('replaces the value of a Cookie or Set-Cookie header line', () => {
    expect(redactText('Cookie: session=abc; csrf=def\nSet-Cookie: id=xyz; HttpOnly\nHost: example.com')).toBe(
      'Cookie: [redacted]\nSet-Cookie: [redacted]\nHost: example.com',
    );
  });

  it('replaces a password quoted inside JSON-escaped text', () => {
    const toolResult = JSON.stringify({ content: 'password: "synthetic-password-12345"' });
    expect(redactText(toolResult)).toBe('{"content":"password: \\"[redacted]\\""}');
  });

  it('replaces a cookie quoted inside JSON-escaped text', () => {
    const log = JSON.stringify({ log: JSON.stringify({ Cookie: 'session=abcdef123456' }) });
    expect(redactText(log)).toBe('{"log":"{\\"Cookie\\":\\"[redacted]\\"}"}');
  });

  it('replaces a raw credential value that contains a backslash whole', () => {
    expect(redactText('password=abc\\defghij next')).toBe('password=[redacted] next');
  });

  it('replaces the value of a camelCase-prefixed credential in JSON text', () => {
    expect(redactText(JSON.stringify({ githubToken: 'synthetic-token-123' }))).toBe('{"githubToken":"[redacted]"}');
  });

  it('keeps a token count under a prefixed singular token key', () => {
    expect(redactText('{"maxToken": 409600}')).toBe('{"maxToken": 409600}');
  });

  it('keeps a token count followed by a closing brace in compact JSON text', () => {
    expect(redactText('{"max_token":128000}')).toBe('{"max_token":128000}');
  });

  it('replaces a quoted credential value that contains a closing bracket or brace whole', () => {
    expect(redactText('{"password":"abc]def}ghi"}')).toBe('{"password":"[redacted]"}');
  });

  it.each(['authToken', 'accessToken', 'refresh_token', 'bearerToken'])('replaces a number under %s and keeps the closing brace', (key) => {
    expect(redactText(`{"${key}":12345678}`)).toBe(`{"${key}":[redacted]}`);
  });

  it('replaces a quoted number under a bare token key', () => {
    expect(redactText('{"token":"12345678"}')).toBe('{"token":"[redacted]"}');
  });

  it('replaces an unquoted credential value that contains a closing brace whole', () => {
    expect(redactText('PASSWORD=Xy7}kQ9mZ2pLq')).toBe('PASSWORD=[redacted]');
  });

  it('replaces an unquoted credential value with a closing brace after its sixth character whole', () => {
    expect(redactText('password=abcdef}xyz123')).toBe('password=[redacted]');
  });

  it.each(['password=ab}}cdefghij', 'password=ab}]cdefghij', 'password=abcdef}}xyz123'])(
    'replaces an unquoted credential value with adjacent closing brackets inside it whole: %s',
    (input) => {
      expect(redactText(input)).toBe('password=[redacted]');
    },
  );

  it.each([
    ['{"a":{"authToken":12345678}}', '{"a":{"authToken":[redacted]}}'],
    ['{"a":[{"accessToken":12345678}]}', '{"a":[{"accessToken":[redacted]}]}'],
    ['{a={password=abcdefgh}}', '{a={password=[redacted]}}'],
    ['[{"max_token":128000}]', '[{"max_token":128000}]'],
  ])('keeps the closing brackets of nested compact JSON text: %s', (input, expected) => {
    expect(redactText(input)).toBe(expected);
  });

  it.each([
    ['{"a":{"authToken":12345678}}\\n', '{"a":{"authToken":[redacted]}}\\n'],
    ['{"authToken":12345678})', '{"authToken":[redacted]})'],
    ['{"a":{"authToken":12345678}})', '{"a":{"authToken":[redacted]}})'],
    ['(see {"a":[{"accessToken":12345678}]})', '(see {"a":[{"accessToken":[redacted]}]})'],
  ])('keeps closing brackets followed by an escape or a parenthesis: %s', (input, expected) => {
    expect(redactText(input)).toBe(expected);
  });

  it.each(['password=ab})cdefgh', 'password=abc}\\defgh', 'password=abcdefg}\\xyz', 'password=abcdefg])xyz12'])(
    'replaces an unquoted credential value with closing brackets before a raw ) or \\ inside it whole: %s',
    (input) => {
      expect(redactText(input)).toBe('password=[redacted]');
    },
  );

  it.each([
    ['})', `password=a${'})'.repeat(50_000)}x`],
    ['}\\', `password=a${'}\\'.repeat(50_000)}x`],
  ])('replaces a credential value with a 100,000-character run of %s inside it whole', (_run, input) => {
    expect(redactText(input)).toBe('password=[redacted]');
  });

  it('keeps a 100,000-bracket run and the parenthesis that close a credential value', () => {
    const brackets = '}'.repeat(100_000);
    expect(redactText(`(password=abcdefgh${brackets})`)).toBe(`(password=[redacted]${brackets})`);
  });

  it('counts each closing bracket inside an unquoted credential value toward its six-character minimum', () => {
    expect(redactText('password=a}}}}x')).toBe('password=[redacted]');
  });

  it('replaces a credential value with a 100,000-bracket run inside it whole', () => {
    expect(redactText(`password=a${'}'.repeat(100_000)}x`)).toBe('password=[redacted]');
  });

  it('keeps a 100,000-bracket run that closes a credential value', () => {
    const brackets = ']'.repeat(100_000);
    expect(redactText(`password=abcdefgh${brackets}`)).toBe(`password=[redacted]${brackets}`);
  });

  it('keeps a boolean flag under a credential-named key', () => {
    expect(redactText('hasPassword: true, requiresToken: false')).toBe('hasPassword: true, requiresToken: false');
  });

  it('replaces a secret value that appears JSON-escaped', () => {
    const secret = 'pa"ss\\word-123';
    const toolResult = JSON.stringify({ error: `bad login: ${secret}` });
    expect(redactText(toolResult, [secret])).toBe('{"error":"bad login: [redacted]"}');
  });
});

describe('secretsFromEnv', () => {
  it('takes the values of credential-named vars', () => {
    expect(secretsFromEnv({ ANTHROPIC_API_KEY: 'k-1234567890', SNOWFLAKE_PASSWORD: 'password-value' }).sort()).toEqual(['k-1234567890', 'password-value']);
  });

  it('takes a URL with a password whatever the var is named', () => {
    expect(secretsFromEnv({ DATABASE_URL: 'postgres://u:p@localhost:5432/db' })).toEqual(['postgres://u:p@localhost:5432/db']);
  });

  it('skips vars that are not credentials', () => {
    expect(secretsFromEnv({ DATABASE_HOST: 'localhost-database-host', HOME_URL: 'https://example.com/path' })).toEqual([]);
  });

  it('skips values too short to replace everywhere', () => {
    expect(secretsFromEnv({ AUTH_SECRET: 'short', AGENT_MAX_TOKENS: '8000' })).toEqual([]);
  });

  it('lists longer values first, so a secret that contains another is replaced whole', () => {
    expect(secretsFromEnv({ A_TOKEN: 'abcdefgh', B_TOKEN: 'abcdefgh-longer' })).toEqual(['abcdefgh-longer', 'abcdefgh']);
  });

  it('lists a value shared by two vars once', () => {
    expect(secretsFromEnv({ A_TOKEN: 'same-secret', B_TOKEN: 'same-secret' })).toEqual(['same-secret']);
  });

  it('takes any var whose name ends in _KEY', () => {
    expect(secretsFromEnv({ AUTH_RESEND_KEY: 're_1234567890', EXAMPLE_DB_KEY: 'supabase-db-key-value' })).toEqual([
      'supabase-db-key-value',
      're_1234567890',
    ]);
  });
});

describe('redactSecrets', () => {
  it('redacts strings at any depth', () => {
    const input = {
      toolCalls: [{ name: 'query_snowflake', input: { sql: 'SELECT 1' }, result: { error: 'auth failed for sk-ant-api03-AbCdEfGhIjKlMnOpQrSt' } }],
      plain: 'env value MY-SECRET-VALUE here',
    };
    expect(redactSecrets(input, ['MY-SECRET-VALUE'])).toEqual({
      toolCalls: [{ name: 'query_snowflake', input: { sql: 'SELECT 1' }, result: { error: `auth failed for ${REDACTED}` } }],
      plain: `env value ${REDACTED} here`,
    });
  });

  it('replaces the value of a credential-named key and keeps other keys', () => {
    expect(redactSecrets({ config: { password: 'pw', apiKey: 'anything', tokens: { input: 12 } } }, [])).toEqual({
      config: { password: REDACTED, apiKey: REDACTED, tokens: { input: 12 } },
    });
  });

  it('leaves its input untouched', () => {
    const input = { password: 'pw' };
    redactSecrets(input, []);
    expect(input.password).toBe('pw');
  });

  it('replaces non-string values under a credential-named key', () => {
    expect(redactSecrets({ password: 12345678, 'set-cookie': ['a=1', 'b=2'] }, [])).toEqual({ password: REDACTED, 'set-cookie': REDACTED });
  });

  it('treats x-api-key as a credential-named key', () => {
    expect(redactSecrets({ headers: { 'x-api-key': 'k' } }, [])).toEqual({ headers: { 'x-api-key': REDACTED } });
  });

  it('keeps a null under a credential-named key', () => {
    expect(redactSecrets({ token: null }, [])).toEqual({ token: null });
  });

  it('keeps a boolean flag under a credential-named key', () => {
    expect(redactSecrets({ hasPassword: true, requiresToken: false }, [])).toEqual({ hasPassword: true, requiresToken: false });
  });

  it('replaces a structured credential under a credential-named key', () => {
    expect(redactSecrets({ cookie: [{ name: 'sid', value: 'secretsecret' }], token: { value: 'abcdefghijkl' } }, [])).toEqual({
      cookie: REDACTED,
      token: REDACTED,
    });
  });

  it('replaces a typed credential under a credential-named key', () => {
    expect(redactSecrets({ token: { type: 'bearer', value: 'abcdefghijkl' } }, [])).toEqual({ token: REDACTED });
  });

  it('replaces a credential under a credential-named key that has a properties field among other keys', () => {
    expect(redactSecrets({ cookie: { properties: {}, value: 'secretsecret' } }, [])).toEqual({ cookie: REDACTED });
  });

  it('replaces the value of a camelCase-prefixed credential key', () => {
    expect(redactSecrets({ input: { snowflakePassword: 'synthetic-secret-123' } }, [])).toEqual({ input: { snowflakePassword: REDACTED } });
  });

  it('replaces the value of a snake_case-prefixed credential key', () => {
    expect(redactSecrets({ input: { db_password: 'synthetic-secret-456' } }, [])).toEqual({ input: { db_password: REDACTED } });
  });

  it('replaces the value of an all-lowercase run-together credential key', () => {
    expect(redactSecrets({ authtoken: 'synthetic-secret-1', dbpassword: 'synthetic-secret-2' }, [])).toEqual({
      authtoken: REDACTED,
      dbpassword: REDACTED,
    });
  });

  it('keeps a number under an all-lowercase run-together token key, a count', () => {
    expect(redactSecrets({ maxtoken: 409600 }, [])).toEqual({ maxtoken: 409600 });
  });

  it('keeps a number under a prefixed singular token key, a count', () => {
    expect(redactSecrets({ maxToken: 409600 }, [])).toEqual({ maxToken: 409600 });
  });

  it('replaces a number under an auth, access, refresh or bearer token key', () => {
    expect(redactSecrets({ authToken: 12345678, accessToken: 1234567890123, refresh_token: 12345678, bearerToken: 12345678 }, [])).toEqual({
      authToken: REDACTED,
      accessToken: REDACTED,
      refresh_token: REDACTED,
      bearerToken: REDACTED,
    });
  });

  it('keeps keys that end in a non-credential key name', () => {
    expect(redactSecrets({ primaryKey: 'user_id', sortKey: 'created_at' }, [])).toEqual({ primaryKey: 'user_id', sortKey: 'created_at' });
  });

  it('keeps a tool schema property named after a credential, and still redacts inside it', () => {
    const schema = { properties: { token: { type: 'string', description: 'e.g. sk-ant-api03-AbCdEfGhIjKlMnOpQrSt' } } };
    expect(redactSecrets(schema, [])).toEqual({ properties: { token: { type: 'string', description: `e.g. ${REDACTED}` } } });
  });

  it.each([
    ['default', { type: 'string', default: 'synthetic-default-1' }],
    ['examples', { type: 'string', examples: ['synthetic-example-1', 'synthetic-example-2'] }],
    ['const', { type: 'string', const: 'synthetic-const-1' }],
    ['enum', { type: 'string', enum: ['synthetic-enum-1', 'synthetic-enum-2'] }],
  ])('replaces the %s of a schema under a credential-named key and keeps its structure', (keyword, schema) => {
    expect(redactSecrets({ password: schema }, [])).toEqual({ password: { type: 'string', [keyword]: REDACTED } });
  });

  it('replaces value keywords at any depth of a schema under a credential-named key', () => {
    const schema = {
      properties: {
        snowflakePassword: {
          type: 'object',
          description: 'login',
          properties: { value: { type: 'string', default: 'synthetic-nested-1' }, kind: { type: 'string', enum: ['synthetic-nested-2'] } },
          anyOf: [{ type: 'string', const: 'synthetic-nested-3' }],
          items: { type: 'string', examples: ['synthetic-nested-4'] },
          required: ['value'],
        },
      },
    };
    expect(redactSecrets(schema, [])).toEqual({
      properties: {
        snowflakePassword: {
          type: 'object',
          description: 'login',
          properties: { value: { type: 'string', default: REDACTED }, kind: { type: 'string', enum: REDACTED } },
          anyOf: [{ type: 'string', const: REDACTED }],
          items: { type: 'string', examples: REDACTED },
          required: ['value'],
        },
      },
    });
  });

  it('keeps the value keywords of a tool schema outside credential-named keys', () => {
    const schema = {
      type: 'object',
      properties: {
        limit: { type: 'integer', default: 100, examples: [10, 50] },
        mode: { type: 'string', enum: ['fast', 'full'], const: 'fast' },
        token: { type: 'string', description: 'API token' },
      },
      required: ['token'],
    };
    expect(redactSecrets(schema, [])).toEqual(schema);
  });

  it('walks properties named default, enum, const or examples in a credential schema as schemas', () => {
    const schema = {
      password: {
        type: 'object',
        properties: { default: { type: 'string', default: 'synthetic-prop-1' }, enum: { type: 'string' }, const: { type: 'boolean' }, examples: { type: 'integer' } },
        required: ['default'],
      },
    };
    expect(redactSecrets(schema, [])).toEqual({
      password: {
        type: 'object',
        properties: { default: { type: 'string', default: REDACTED }, enum: { type: 'string' }, const: { type: 'boolean' }, examples: { type: 'integer' } },
        required: ['default'],
      },
    });
  });

  it('replaces a non-schema entry named default in a credential schema properties map', () => {
    expect(redactSecrets({ password: { type: 'object', properties: { default: 'synthetic-prop-2' } } }, [])).toEqual({
      password: { type: 'object', properties: { default: REDACTED } },
    });
  });

  it('keeps a boolean property schema named default in a credential schema properties map', () => {
    expect(redactSecrets({ password: { type: 'object', properties: { default: false, enum: true } } }, [])).toEqual({
      password: { type: 'object', properties: { default: false, enum: true } },
    });
  });

  it('keeps a boolean property schema named default in a credential schema properties map in JSON text', () => {
    const text = '{"password":{"type":"object","properties":{"default":false,"enum":true}}}';
    expect(redactSecrets(text, [])).toBe(text);
  });

  it('redacts a credential schema inside compact JSON text and writes it back compact', () => {
    const text = JSON.stringify({ rows: [{ password: { type: 'string', default: 'synthetic-json-1', enum: ['synthetic-json-2'] } }] });
    expect(redactSecrets(text, [])).toBe(JSON.stringify({ rows: [{ password: { type: 'string', default: REDACTED, enum: REDACTED } }] }));
  });

  it('writes redacted JSON text back in its own indentation', () => {
    const text = JSON.stringify([{ apiKey: { type: 'string', const: 'synthetic-json-3' } }], null, 2);
    expect(redactSecrets(text, [])).toBe(JSON.stringify([{ apiKey: { type: 'string', const: REDACTED } }], null, 2));
  });

  it('redacts JSON text inside JSON text', () => {
    const inner = JSON.stringify({ token: { type: 'string', examples: ['synthetic-json-4'] } });
    expect(redactSecrets(JSON.stringify({ output: inner }), [])).toBe(
      JSON.stringify({ output: JSON.stringify({ token: { type: 'string', examples: REDACTED } }) }),
    );
  });

  it('keeps JSON text with nothing to redact byte for byte', () => {
    const text = '{ "limit" : 100, "big": 12345678901234567890, "mode": { "type": "string", "enum": ["fast"] } }';
    expect(redactSecrets(text, [])).toBe(text);
  });

  it.each([
    ['a trailing newline', '{"password":{"type":"string","default":"synthetic-ws-1"}}\n', '{"password":{"type":"string","default":"[redacted]"}}\n'],
    ['leading spaces', '  {"password":{"type":"string","default":"synthetic-ws-2"}}', '  {"password":{"type":"string","default":"[redacted]"}}'],
    ['CRLF indentation', '[\r\n  {"token": {"type": "string", "const": "synthetic-ws-3"}}\r\n]\r\n', '[\r\n  {"token": {"type": "string", "const": "[redacted]"}}\r\n]\r\n'],
  ])('parses JSON text with %s and keeps the whitespace', (_, text, expected) => {
    expect(redactSecrets(text, [])).toBe(expected);
  });

  it('keeps whitespace-padded JSON text with nothing to redact byte for byte', () => {
    const text = '\n\t{ "limit": 100 }\n';
    expect(redactSecrets(text, [])).toBe(text);
  });

  it('keeps unsafe integers, overflowing and signed-zero numbers as written when JSON text is rewritten', () => {
    const text = '{"id":12345678901234567890,"neg":-9007199254740993,"huge":1e400,"z":-0,"f":1.0,"e":2E+3,"password":{"type":"string","default":"synthetic-num-1"}}';
    expect(redactSecrets(text, [])).toBe(
      '{"id":12345678901234567890,"neg":-9007199254740993,"huge":1e400,"z":-0,"f":1.0,"e":2E+3,"password":{"type":"string","default":"[redacted]"}}',
    );
  });

  it('keeps numbers exact when only redactText replaces something in JSON text', () => {
    const text = '{"id":12345678901234567890,"note":"password: synthetic-num-2","huge":1e400}';
    expect(redactSecrets(text, [])).toBe('{"id":12345678901234567890,"note":"password: [redacted]","huge":1e400}');
  });

  it('keeps an env secret replacement lossless in JSON text', () => {
    const text = '{"id":12345678901234567890,"note":"conn synthetic-env-secret-1 ok", "z": -0}';
    expect(redactSecrets(text, ['synthetic-env-secret-1'])).toBe('{"id":12345678901234567890,"note":"conn [redacted] ok", "z": -0}');
  });

  it('redacts every occurrence of a duplicated credential key and keeps other duplicates, key order and spacing', () => {
    const text = '{ "2": "b", "1": "a", "note": 1, "note": 2, "password": "synthetic-dup-1", "password": "synthetic-dup-2" }';
    expect(redactSecrets(text, [])).toBe('{ "2": "b", "1": "a", "note": 1, "note": 2, "password": "[redacted]", "password": "[redacted]" }');
  });

  it('blanks a credential-named object with a duplicate key whole instead of trusting it as a schema', () => {
    const text = '{"token":{"type":"string","type":"string","x":"synthetic-dup-3"},"n":12345678901234567890}';
    expect(redactSecrets(text, [])).toBe('{"token":"[redacted]","n":12345678901234567890}');
  });

  it('keeps escapes outside a replaced value', () => {
    const text = '{"msg":"caf\\u00e9 \\/ ok","apiKey":{"type":"string","examples":["synthetic-esc-1"]}}';
    expect(redactSecrets(text, [])).toBe('{"msg":"caf\\u00e9 \\/ ok","apiKey":{"type":"string","examples":"[redacted]"}}');
  });

  it.each([
    ['plain text', 'login failed for password=synthetic-text-1 on host'],
    ['a URL', 'connect postgres://app:synthetic-text-2@db:5432/app'],
    ['an env secret', 'echo synthetic-text-secret-3'],
  ])('redacts a credential in %s outside JSON', (_, text) => {
    const out = redactSecrets(text, ['synthetic-text-secret-3']);
    expect(out).toBe(redactText(text, ['synthetic-text-secret-3']));
    expect(out).not.toContain('synthetic-text');
  });

  it.each([
    ['prose around JSON', 'schema: {"password":{"type":"string"}} ok'],
    ['invalid JSON', '{"password":{"type":"string","default":'],
    ['a JSON string literal', '"{}"'],
    ['braces in prose', '{see the docs}'],
  ])('gives %s redactText only', (_, text) => {
    expect(redactSecrets(text, [])).toBe(redactText(text, []));
  });
});

describe('redactSecrets JSON-text bounds', () => {
  const nested = (levels: number, inner: string): string => '{"a":'.repeat(levels) + inner + '}'.repeat(levels);

  it('scans JSON text up to 1,000,000 chars, five times a tool result cap', () => {
    const text = '{"note":"' + 'x'.repeat(999_000) + '","password":"synthetic-size-1"}';
    expect(text.length).toBeLessThanOrEqual(1_000_000);
    expect(redactSecrets(text, [])).toBe('{"note":"' + 'x'.repeat(999_000) + '","password":"[redacted]"}');
  });

  it.each([
    ['one char over the bound', 1_000_001 - '{"note":"","password":"synthetic-size-2"}'.length],
    ['a 10M-char string literal', 10_000_000],
  ])('replaces JSON text %s whole with a marker', (_, n) => {
    const text = '{"note":"' + 'x'.repeat(n) + '","password":"synthetic-size-2"}';
    expect(text.length).toBeGreaterThan(1_000_000);
    expect(redactSecrets(text, [])).toBe(JSON_TEXT_TOO_LARGE);
    expect(redactSecrets({ content: text, keep: 'ok' }, [])).toEqual({ content: JSON_TEXT_TOO_LARGE, keep: 'ok' });
  });

  it('gives large text that is not JSON redactText only, as before', () => {
    const text = '{' + 'x'.repeat(1_000_001) + ' password=synthetic-size-3}';
    expect(redactSecrets(text, [])).toBe(redactText(text, []));
  });

  it('scans JSON text nested 256 levels deep', () => {
    const text = nested(255, '{"password":"synthetic-deep-1","n":12345678901234567890}');
    expect(redactSecrets(text, [])).toBe(nested(255, '{"password":"[redacted]","n":12345678901234567890}'));
  });

  it.each([257, 3_000, 50_000])('replaces objects nested %i levels deep whole with a marker', (levels) => {
    const text = nested(levels - 1, '{"password":"synthetic-deep-2"}');
    expect(redactSecrets(text, [])).toBe(JSON_TEXT_TOO_DEEP);
  });

  it('replaces arrays nested past the bound whole with a marker', () => {
    expect(redactSecrets('['.repeat(50_000) + ']'.repeat(50_000), [])).toBe(JSON_TEXT_TOO_DEEP);
  });

  it('does not count brackets inside strings, escaped quotes included, as nesting', () => {
    const text = '{"note":"\\"' + '[{'.repeat(1_000) + '","password":"synthetic-deep-3"}';
    expect(redactSecrets(text, [])).toBe('{"note":"\\"' + '[{'.repeat(1_000) + '","password":"[redacted]"}');
  });

  it('marks only the too-deep JSON text quoted inside other JSON text', () => {
    const text = JSON.stringify({ result: nested(300, '{"password":"synthetic-deep-4"}'), id: '12345678901234567890' });
    expect(redactSecrets(text, [])).toBe(JSON.stringify({ result: JSON_TEXT_TOO_DEEP, id: '12345678901234567890' }));
  });

  it('scans JSON text at the nesting bound quoted three levels deep', () => {
    let text = nested(255, '{"password":"synthetic-deep-5"}');
    for (let level = 1; level < 4; level++) text = nested(255, JSON.stringify(text));
    const out = redactSecrets(text, []);
    expect(out).not.toContain('synthetic-deep-5');
    expect(out).toContain('password');
  });

  it('scans and redacts JSON text quoted three levels deep in place', () => {
    const schema = (value: string): string => JSON.stringify({ password: { type: 'string', default: value } });
    const quote = (inner: string): string => JSON.stringify({ output: inner, id: '12345678901234567890' });
    let text = schema('synthetic-quoted-2');
    let expected = schema(REDACTED);
    for (let level = 1; level <= 3; level++) {
      text = quote(text);
      expected = quote(expected);
    }
    expect(redactSecrets(text, [])).toBe(expected);
  });

  it('replaces JSON text quoted four or more levels deep whole with a marker', () => {
    // redactText alone keeps this default: the value is not under a credential-named key.
    const schema = JSON.stringify({ password: { type: 'string', default: 'synthetic-quoted-1' } });
    expect(redactText(schema, [])).toContain('synthetic-quoted-1');
    const quote = (inner: string): string => JSON.stringify({ output: inner, id: '12345678901234567890' });
    let text = schema;
    let expected = JSON_TEXT_QUOTED_TOO_DEEP;
    for (let level = 1; level <= 4; level++) {
      text = quote(text);
      expected = quote(expected);
    }
    expect(redactSecrets(text, [])).toBe(expected);
  });
});
