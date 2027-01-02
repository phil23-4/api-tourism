const {
  sha256Hex,
  formatBusinessHours,
  resolveLegalPlaceholders,
  validateLegalDocumentData,
} = require('../../../src/utils/legalContent');

const settings = {
  legalName: 'Zim Tourism Platform (Private) Limited',
  tradingName: 'Explore Zimbabwe',
  website: 'https://example.com',
  supportWhatsApp: '+263771234567',
  supportEmail: 'support@example.com',
  dpoContact: { name: 'Data Protection Officer', email: 'dpo@example.com', phone: '+263771234568' },
  businessHours: {
    timezone: 'Africa/Harare',
    schedule: [
      { dayOfWeek: 1, open: '08:00', close: '17:00' },
      { dayOfWeek: 2, open: '08:00', close: '17:00' },
      { dayOfWeek: 3, open: '08:00', close: '17:00' },
      { dayOfWeek: 4, open: '08:00', close: '17:00' },
      { dayOfWeek: 5, open: '08:00', close: '17:00' },
      { dayOfWeek: 6, open: '09:00', close: '13:00' },
    ],
  },
  authorisedSignatory: { name: 'Tendai Founder', title: 'Director' },
};

describe('sha256Hex', () => {
  test('produces the lowercase SHA-256 hex digest of the resolved body', () => {
    expect(sha256Hex('hello')).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    expect(sha256Hex('# Terms')).toBe(sha256Hex('# Terms'));
    expect(sha256Hex('# Terms')).not.toBe(sha256Hex('# Term'));
  });
});

describe('formatBusinessHours', () => {
  test('groups consecutive days sharing the same hours in CAT', () => {
    expect(formatBusinessHours(settings.businessHours)).toBe(
      'Monday-Friday 08:00-17:00; Saturday 09:00-13:00 (Africa/Harare)'
    );
  });

  test('returns null when no schedule is configured', () => {
    expect(formatBusinessHours(null)).toBeNull();
    expect(formatBusinessHours({ schedule: [] })).toBeNull();
  });
});

describe('resolveLegalPlaceholders', () => {
  test('resolves platform and document placeholders from settings and metadata', () => {
    const result = resolveLegalPlaceholders(
      '{{platform.legalName}} / {{platform.tradingName}} / {{platform.website}} / {{platform.supportEmail}} / ' +
        '{{platform.supportWhatsApp}} / {{platform.dpoEmail}} / {{platform.signatoryName}} / ' +
        '{{platform.signatoryTitle}} / {{platform.businessHours}} / {{document.version}} / ' +
        '{{document.effectiveDate}}',
      {
        settings,
        effectiveAt: new Date('2027-01-01T23:30:00.000Z'),
        version: '1.0.0',
      }
    );

    expect(result.unresolvedTokens).toEqual([]);
    expect(result.body).toBe(
      'Zim Tourism Platform (Private) Limited / Explore Zimbabwe / https://example.com / support@example.com / ' +
        '+263771234567 / dpo@example.com / Tendai Founder / Director / ' +
        'Monday-Friday 08:00-17:00; Saturday 09:00-13:00 (Africa/Harare) / 1.0.0 / 2027-01-02'
    );
  });

  test('reports unknown and empty tokens instead of dropping them', () => {
    const result = resolveLegalPlaceholders('{{platform.legalName}} {{unknown.token}} {{platform.dpoPhone}}', {
      settings: { ...settings, dpoContact: { name: 'DPO', email: 'dpo@example.com' } },
      effectiveAt: new Date('2027-01-01T00:00:00.000Z'),
      version: '1.0.0',
    });

    expect(result.body).toContain('{{unknown.token}}');
    expect(result.body).toContain('{{platform.dpoPhone}}');
    expect(result.unresolvedTokens).toEqual(['unknown.token', 'platform.dpoPhone']);
  });

  test('reports malformed leftover braces', () => {
    const result = resolveLegalPlaceholders('Text {{platform.legalName} and {{', { settings });
    expect(result.unresolvedTokens).toEqual(['malformed-placeholder']);
  });

  test('does not resolve tokens when no platform settings exist', () => {
    const result = resolveLegalPlaceholders('{{platform.legalName}}', { settings: null });
    expect(result.unresolvedTokens).toEqual(['platform.legalName']);
  });
});

describe('validateLegalDocumentData', () => {
  test('accepts null and JSON objects and returns a detached clone', () => {
    expect(validateLegalDocumentData(null)).toBeNull();
    expect(validateLegalDocumentData(undefined)).toBeNull();
    const input = { fees: [{ label: 'Park entry', amountMinor: 1000 }] };
    const output = validateLegalDocumentData(input);
    expect(output).toEqual(input);
    expect(output).not.toBe(input);
    expect(output.fees[0]).not.toBe(input.fees[0]);
  });

  test('rejects non-objects, forbidden keys, unsupported values, and oversized data', () => {
    expect(() => validateLegalDocumentData([])).toThrow(/must be an object/);
    expect(() => validateLegalDocumentData('text')).toThrow(/must be an object/);
    expect(() => validateLegalDocumentData({ $where: 'x' })).toThrow(/forbidden key/);
    expect(() => validateLegalDocumentData({ 'a.b': 'x' })).toThrow(/forbidden key/);
    expect(() => validateLegalDocumentData(JSON.parse('{"__proto__":{"polluted":true}}'))).toThrow(/forbidden key/);
    expect(() => validateLegalDocumentData({ nested: { bad: () => {} } })).toThrow(/JSON-compatible/);
    expect(() => validateLegalDocumentData({ nested: { big: 'x'.repeat(40000) } })).toThrow(/at most/);
  });
});
