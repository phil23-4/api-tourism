const { loadLegalSeedDocuments } = require('../../../src/services/legalSeed.service');
const { resolveLegalPlaceholders } = require('../../../src/utils/legalContent');

const settings = {
  legalName: 'Zim Tourism Platform (Private) Limited',
  tradingName: 'Explore Zimbabwe',
  website: 'https://example.com',
  supportWhatsApp: '+263771234567',
  supportEmail: 'support@example.com',
  dpoContact: { name: 'Data Protection Officer', email: 'dpo@example.com', phone: '+263771234568' },
  businessHours: {
    timezone: 'Africa/Harare',
    schedule: [{ dayOfWeek: 1, open: '08:00', close: '17:00' }],
  },
  authorisedSignatory: { name: 'Tendai Founder', title: 'Director' },
};

describe('version-controlled legal seed documents', () => {
  const documents = loadLegalSeedDocuments();

  test('load the manifest with all legal document kinds', () => {
    expect(documents.map((entry) => entry.kind).sort()).toEqual(
      ['park_fee_notice', 'partner_agreement_template', 'privacy_policy', 'refund_policy', 'terms_of_service'].sort()
    );
    documents.forEach((entry) => {
      expect(entry.version).toBe('1.0.0');
      expect(entry.bodyMarkdown.length).toBeGreaterThan(100);
      expect(entry.file.endsWith('.md')).toBe(true);
    });
  });

  test('privacy policy and terms resolve fully against complete platform settings', () => {
    ['privacy_policy', 'terms_of_service'].forEach((kind) => {
      const entry = documents.find((document) => document.kind === kind);
      const result = resolveLegalPlaceholders(entry.bodyMarkdown, {
        settings,
        effectiveAt: entry.effectiveAt,
        version: entry.version,
      });
      expect(result.unresolvedTokens).toEqual([]);
      expect(result.body).toContain('Zim Tourism Platform (Private) Limited');
      expect(result.body).toContain('support@example.com');
      expect(result.body).not.toContain('{{');
      expect(result.body).not.toContain('[Platform Name]');
    });
  });

  test('open-decision documents keep unresolved placeholders so publishing is blocked', () => {
    const expectations = {
      refund_policy: 'refundPolicy.over30DaysOutcome',
      park_fee_notice: 'parkFees.schedule',
      partner_agreement_template: 'agreement.commissionRate',
    };
    Object.entries(expectations).forEach(([kind, token]) => {
      const entry = documents.find((document) => document.kind === kind);
      const result = resolveLegalPlaceholders(entry.bodyMarkdown, {
        settings,
        effectiveAt: entry.effectiveAt,
        version: entry.version,
      });
      expect(result.unresolvedTokens).toContain(token);
    });
  });
});
