/* eslint-disable no-bitwise, no-restricted-syntax */
/* global BigInt */
const net = require('net');

const normalizeIp = (value) => {
  let ip = String(value || '').trim();
  if (!ip) return '';
  if (ip.startsWith('[')) {
    const closing = ip.indexOf(']');
    if (closing > 0) ip = ip.slice(1, closing);
  } else if (
    // eslint-disable-next-line security/detect-unsafe-regex
    /^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)
  ) {
    ip = ip.slice(0, ip.lastIndexOf(':'));
  }
  const zone = ip.indexOf('%');
  if (zone >= 0) ip = ip.slice(0, zone);
  if (ip.toLowerCase().startsWith('::ffff:') && net.isIPv4(ip.slice(7))) return ip.slice(7);
  return ip;
};

const ipv4ToBigInt = (ip) => ip.split('.').reduce((result, part) => (result << BigInt(8)) | BigInt(Number(part)), BigInt(0));

const ipv6ToBigInt = (raw) => {
  let ip = raw.toLowerCase();
  if (ip.includes('.')) {
    const lastColon = ip.lastIndexOf(':');
    const octets = ip
      .slice(lastColon + 1)
      .split('.')
      .map(Number);
    if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
    ip = `${ip.slice(0, lastColon + 1)}${((octets[0] << 8) | octets[1]).toString(16)}:${(
      (octets[2] << 8) |
      octets[3]
    ).toString(16)}`;
  }
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...left, ...Array(missing).fill('0'), ...right];
  if (groups.length !== 8) return null;
  let result = BigInt(0);
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    result = (result << BigInt(16)) | BigInt(parseInt(group, 16));
  }
  return result;
};

const ipToBigInt = (value) => {
  const ip = normalizeIp(value);
  const version = net.isIP(ip);
  if (version === 4) return { version, value: ipv4ToBigInt(ip), bits: 32 };
  if (version === 6) {
    const parsed = ipv6ToBigInt(ip);
    return parsed === null ? null : { version, value: parsed, bits: 128 };
  }
  return null;
};

const parseCidr = (value) => {
  const [rawAddress, rawPrefix] = String(value || '')
    .trim()
    .split('/');
  const address = normalizeIp(rawAddress);
  const version = net.isIP(address);
  if (!version) return null;
  const bits = version === 4 ? 32 : 128;
  const prefix = rawPrefix === undefined ? bits : Number(rawPrefix);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits) return null;
  const parsed = ipToBigInt(address);
  if (!parsed) return null;
  const shift = BigInt(bits - prefix);
  const mask = prefix === 0 ? BigInt(0) : ((BigInt(1) << BigInt(prefix)) - BigInt(1)) << shift;
  return { version, prefix, bits, mask, network: parsed.value & mask };
};

const isValidCidr = (value) => parseCidr(value) !== null;

const ipInCidr = (ip, cidr) => {
  const parsedIp = ipToBigInt(ip);
  const parsedCidr = parseCidr(cidr);
  if (!parsedIp || !parsedCidr || parsedIp.version !== parsedCidr.version) return false;
  return (parsedIp.value & parsedCidr.mask) === parsedCidr.network;
};

const ipInAnyCidr = (ip, cidrs = []) => cidrs.some((cidr) => ipInCidr(ip, cidr));

module.exports = { normalizeIp, parseCidr, isValidCidr, ipInCidr, ipInAnyCidr };
