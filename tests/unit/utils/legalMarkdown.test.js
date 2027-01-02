const { renderLegalMarkdown, escapeHtml } = require('../../../src/utils/legalMarkdown');

describe('renderLegalMarkdown', () => {
  test('renders the supported Markdown subset', () => {
    const html = renderLegalMarkdown(
      [
        '# Title',
        '',
        'A paragraph with **bold**, *italic*, `code`, and a [link](https://example.com/path?a=1&b=2).',
        '',
        '- first',
        '- second',
        '',
        '1. one',
        '2. two',
        '',
        '> quoted text',
        '',
        '---',
        '',
        '```',
        'const x = 1 < 2;',
        '```',
      ].join('\n')
    );

    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>italic</em>');
    expect(html).toContain('<code>code</code>');
    expect(html).toContain('<a href="https://example.com/path?a=1&amp;b=2" rel="noopener noreferrer">link</a>');
    expect(html).toContain('<ul><li>first</li><li>second</li></ul>');
    expect(html).toContain('<ol><li>one</li><li>two</li></ol>');
    expect(html).toContain('<blockquote><p>quoted text</p></blockquote>');
    expect(html).toContain('<hr>');
    expect(html).toContain('<pre><code>const x = 1 &lt; 2;</code></pre>');
  });

  test('escapes raw HTML and refuses unsafe link schemes', () => {
    const html = renderLegalMarkdown(
      '<script>alert("x")</script> [click](javascript:alert(1)) [data](data:text/html,hi) [ok](https://example.com)'
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('href="data:');
    expect(html).toContain('<a href="https://example.com" rel="noopener noreferrer">ok</a>');
  });

  test('escapes code span and code block content', () => {
    expect(renderLegalMarkdown('`<b>*not bold*</b>`')).toBe('<p><code>&lt;b&gt;*not bold*&lt;/b&gt;</code></p>');
    expect(renderLegalMarkdown('<img src=x onerror=alert(1)>')).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  test('returns an empty string for empty input and normalises line endings', () => {
    expect(renderLegalMarkdown(null)).toBe('');
    expect(renderLegalMarkdown(undefined)).toBe('');
    expect(renderLegalMarkdown('a\r\nb')).toBe('<p>a<br>b</p>');
  });
});

describe('escapeHtml', () => {
  test('escapes HTML metacharacters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });
});
