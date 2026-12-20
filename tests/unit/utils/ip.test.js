const { normalizeIp, parseCidr, ipInCidr, isValidCidr } = require('../../../src/utils/ip');

describe('IP and CIDR utilities', () => {
  test('normalizes IPv4-mapped and bracketed addresses', () => {
    expect(normalizeIp('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(normalizeIp('[2001:db8::1]:443')).toBe('2001:db8::1');
    expect(normalizeIp('fe80::1%lo0')).toBe('fe80::1');
  });

  test('matches IPv4 and IPv6 ranges', () => {
    expect(ipInCidr('127.0.0.1', '127.0.0.0/8')).toBe(true);
    expect(ipInCidr('10.1.2.3', '10.0.0.0/8')).toBe(true);
    expect(ipInCidr('11.1.2.3', '10.0.0.0/8')).toBe(false);
    expect(ipInCidr('::1', '::1/128')).toBe(true);
    expect(ipInCidr('2001:db8::abcd', '2001:db8::/32')).toBe(true);
    expect(ipInCidr('2001:db9::1', '2001:db8::/32')).toBe(false);
    expect(ipInCidr('127.0.0.1', '::1/128')).toBe(false);
  });

  test('rejects malformed CIDRs', () => {
    expect(parseCidr('bad')).toBeNull();
    expect(parseCidr('10.0.0.1/33')).toBeNull();
    expect(parseCidr('2001:db8::/129')).toBeNull();
    expect(isValidCidr('192.0.2.10')).toBe(true);
  });
});
