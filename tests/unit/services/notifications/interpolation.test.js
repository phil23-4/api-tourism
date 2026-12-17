const { interpolate, readPath } = require('../../../../src/services/notifications/interpolation');

describe('notification template interpolation', () => {
  test('substitutes dotted paths and ignores unsafe paths', () => {
    expect(interpolate('Hello {{user.name}} ({{missing}})', { user: { name: 'Tendai' } })).toBe('Hello Tendai ()');
    expect(interpolate('{{__proto__}} {{constructor.name}}', {})).toBe(' ');
    expect(readPath({ a: { b: 'ok' } }, 'a.b')).toBe('ok');
    expect(readPath({}, 'a.b')).toBeUndefined();
  });

  test('escapes HTML by default and allows raw values with triple braces', () => {
    const variables = { name: '<script>alert("x")</script>' };
    expect(interpolate('{{name}} {{{name}}}', variables, { htmlEscape: true })).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; <script>alert("x")</script>'
    );
  });
});
