import { describe, expect, it } from 'vitest';
import { consumerDomainSaveRefusal, isConsumerEmailDomain } from './consumer-email-domains';

describe('isConsumerEmailDomain', () => {
  it.each(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'me.com', 'proton.me', 'protonmail.com', 'aol.com', 'mail.com'])(
    'flags %s',
    (domain) => expect(isConsumerEmailDomain(domain)).toBe(true),
  );

  it.each(['gmx.de', 'gmx.net', 'yandex.ru', 'yandex.com', 'yahoo.co.uk', 'hotmail.fr'])('flags the country domain %s', (domain) =>
    expect(isConsumerEmailDomain(domain)).toBe(true),
  );

  it.each(['live.dev', 'outlook.app', 'yahoo.io', 'gmx.ai', 'hotmail.tech'])('leaves the family name on a company TLD %s alone', (domain) =>
    expect(isConsumerEmailDomain(domain)).toBe(false),
  );

  it.each(['gmx.co.uk', 'yahoo.com.br', 'outlook.com.au'])('flags the second-level country domain %s', (domain) =>
    expect(isConsumerEmailDomain(domain)).toBe(true),
  );

  it('ignores case and surrounding space', () => {
    expect(isConsumerEmailDomain(' Gmail.COM ')).toBe(true);
  });

  it.each(['acme.com', 'example.com', 'mail.acme.com', 'gmail.acme.com', 'notgmail.com'])('leaves the company domain %s alone', (domain) =>
    expect(isConsumerEmailDomain(domain)).toBe(false),
  );
});

describe('consumerDomainSaveRefusal', () => {
  it('refuses saving a consumer domain the admin has not confirmed', () => {
    expect(consumerDomainSaveRefusal(['acme.com', 'gmail.com'], {})).toEqual({
      consumerDomains: ['gmail.com'],
      message: 'gmail.com is a consumer email domain: anyone with an address on gmail.com could sign in. Confirm to allow it anyway.',
    });
  });

  it('ends the message with the caller\'s way to confirm, once', () => {
    expect(consumerDomainSaveRefusal(['gmail.com'], { howToConfirm: 'To confirm, send "allowConsumerDomain": true.' })?.message).toBe(
      'gmail.com is a consumer email domain: anyone with an address on gmail.com could sign in. To confirm, send "allowConsumerDomain": true.',
    );
  });

  it('lets a confirmed consumer domain through', () => {
    expect(consumerDomainSaveRefusal(['gmail.com'], { allowConsumerDomain: true })).toBeNull();
  });

  it('lets company domains through without confirming', () => {
    expect(consumerDomainSaveRefusal(['acme.com'], {})).toBeNull();
  });

  it('asks only for the consumer domains the stored policy does not already allow', () => {
    expect(consumerDomainSaveRefusal(['gmail.com', 'outlook.com'], { alreadyAllowed: ['gmail.com'] })?.consumerDomains).toEqual(['outlook.com']);
  });

  it('matches already-allowed domains regardless of case', () => {
    expect(consumerDomainSaveRefusal(['Gmail.com'], { alreadyAllowed: ['GMAIL.com'] })).toBeNull();
  });
});
