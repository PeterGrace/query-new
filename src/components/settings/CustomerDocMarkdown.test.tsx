// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { CustomerDocMarkdown } from './CustomerDocMarkdown';

afterEach(() => {
  cleanup();
});

describe('CustomerDocMarkdown', () => {
  it('drops HTML comments and shows any other raw HTML as text, never as markup', () => {
    const { container } = render(
      <CustomerDocMarkdown
        markdown={[
          '<!-- GENERATED header -->',
          '',
          '# Doc',
          '',
          'Set it to <app URL>/x/<org id> <!-- inline note --> now.',
          '',
          '<script>window.pwned = 1</script>',
          '',
          '<img src="x" onerror="window.pwned = 1"> and <a href="javascript:alert(1)">click</a>',
          '',
          '<div><iframe srcdoc="<p>x</p>"></iframe></div>',
        ].join('\n')}
      />,
    );
    const text = container.textContent ?? '';
    expect(text).not.toContain('GENERATED');
    expect(text).not.toContain('inline note');
    expect(text).toContain('Set it to <app URL>/x/<org id>  now.');
    expect(text).toContain('<script>window.pwned = 1</script>');
    expect(text).toContain('<img src="x" onerror="window.pwned = 1">');
    expect(container.querySelector('script, img, iframe, div, a')).toBeNull();
  });
});
