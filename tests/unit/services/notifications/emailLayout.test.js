const {
  BRAND,
  safeUrl,
  renderEmailLayout,
  renderBrandedTextEmail,
} = require('../../../../src/services/notifications/emailLayout');

describe('branded email layout', () => {
  test('renders a responsive branded shell with escaped content and footer links', () => {
    const html = renderEmailLayout({
      title: 'Hi <x>',
      preheader: 'Preview & text',
      heading: 'Hello <Tendai>',
      bodyHtml: '<p>Body copy</p>',
      links: [{ href: 'https://app.example/account', label: 'Manage preferences' }],
    });

    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('name="viewport"');
    expect(html).toContain('@media only screen and (max-width: 620px)');
    expect(html).toContain('max-width:600px');
    expect(html).toContain('role="presentation"');
    expect(html).toContain(BRAND.name);
    expect(html).toContain('Hello &lt;Tendai&gt;');
    expect(html).not.toContain('Hello <Tendai>');
    expect(html).toContain('Preview &amp; text');
    expect(html).toContain('https://app.example/account');
    expect(html).toContain('Manage preferences');
    expect(html).toContain('display:none');
  });

  test('never places a non-http link into an href', () => {
    const unsafeUrl = ['java', 'script:alert(1)'].join('');
    expect(safeUrl(unsafeUrl)).toBe('');
    expect(safeUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(safeUrl('https://example.com/?a=1&b=2')).toBe('https://example.com/?a=1&amp;b=2');

    const html = renderEmailLayout({
      heading: 'Safe',
      bodyHtml: `<a href="${safeUrl(unsafeUrl)}">bad</a>`,
      links: [{ href: unsafeUrl, label: 'Bad link' }],
    });
    expect(html).not.toContain(unsafeUrl);
    expect(html).not.toContain('Bad link');
  });

  test('converts text-only templates into branded HTML without losing escaping', () => {
    const html = renderBrandedTextEmail({
      subject: 'Welcome <script>alert(1)</script>',
      text: 'Hello <b>Tendai</b>\nline two\n\nOpen https://app.example/verify?token=a&b=1 to continue.',
    });

    expect(html).toContain('Welcome &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('Welcome <script>');
    expect(html).toContain('&lt;b&gt;Tendai&lt;/b&gt;<br>line two');
    expect(html).toMatch(/<a href="https:\/\/app\.example\/verify\?token=a&amp;b=1"/);
    expect(html).toContain(BRAND.name);
  });
});
