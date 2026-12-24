const Joi = require('joi');
const { CreditNote, Invoice, LedgerEntry } = require('../../models');
const { registerExporter } = require('./registry');

const dateRange = {
  from: Joi.date().iso(),
  to: Joi.date().iso(),
};

const validRange = (value, helpers) => {
  if (value.from && value.to && new Date(value.from) >= new Date(value.to)) {
    return helpers.message('from must be before to');
  }
  return value;
};

const rangeFilters = (fields = {}) => Joi.object({ ...dateRange, ...fields }).custom(validRange);

const ledgerTypes = [
  'charge',
  'refund',
  'payout',
  'adjustment',
  'provider_fee',
  'promo_discount',
  'gift_card_issue',
  'gift_card_purchase',
  'gift_card_reversal',
  'gift_card_redeem',
  'gift_card_void',
  'gift_card_refund',
];

registerExporter({
  kind: 'accounting.ledger',
  permission: 'accounting.export',
  readPermission: 'accounting.read',
  description: 'Immutable general-ledger entries including promotions and gift-card movements',
  filtersSchema: rangeFilters({
    currency: Joi.string().valid('USD', 'ZiG'),
    type: Joi.string().valid(...ledgerTypes),
    account: Joi.string().valid(
      'platform_cash',
      'operator_payable',
      'customer_refund',
      'operator_payout',
      'gift_card_liability',
      'promo_discount'
    ),
  }),
  columns: [
    'createdAt',
    'type',
    'direction',
    'account',
    'amountMinor',
    'currency',
    'description',
    'payment',
    'booking',
    'refund',
    'payout',
    'createdBy',
    'metadata',
  ],
  async *iterate(filters = {}) {
    const query = {};
    if (filters.from || filters.to) {
      query.createdAt = {};
      if (filters.from) query.createdAt.$gte = new Date(filters.from);
      if (filters.to) query.createdAt.$lt = new Date(filters.to);
    }
    if (filters.currency) query.currency = filters.currency;
    if (filters.type) query.type = filters.type;
    if (filters.account) query.account = filters.account;
    const cursor = LedgerEntry.find(query).sort({ createdAt: 1, _id: 1 }).lean().cursor();
    // eslint-disable-next-line no-restricted-syntax
    for await (const entry of cursor) {
      yield {
        createdAt: entry.createdAt,
        type: entry.type,
        direction: entry.direction,
        account: entry.account,
        amountMinor: entry.amountMinor,
        currency: entry.currency,
        description: entry.description,
        payment: entry.payment,
        booking: entry.booking,
        refund: entry.refund,
        payout: entry.payout,
        createdBy: entry.createdBy,
        metadata: entry.metadata,
      };
    }
  },
});

registerExporter({
  kind: 'accounting.invoices',
  permission: 'accounting.export',
  readPermission: 'accounting.read',
  description: 'Issued invoices with discount, payment, credit, and balance snapshots',
  filtersSchema: rangeFilters({
    currency: Joi.string().valid('USD', 'ZiG'),
    status: Joi.string().valid('issued', 'partially_credited', 'credited', 'paid', 'void'),
  }),
  columns: [
    'invoiceNumber',
    'issuedAt',
    'dueAt',
    'status',
    'currency',
    'subtotalMinor',
    'discountMinor',
    'totalMinor',
    'amountPaidMinor',
    'creditedMinor',
    'balanceMinor',
    'booking',
    'user',
    'billingName',
    'billingEmail',
    'paidAt',
    'voidedAt',
  ],
  async *iterate(filters = {}) {
    const query = {};
    if (filters.from || filters.to) {
      query.issuedAt = {};
      if (filters.from) query.issuedAt.$gte = new Date(filters.from);
      if (filters.to) query.issuedAt.$lt = new Date(filters.to);
    }
    if (filters.currency) query.currency = filters.currency;
    if (filters.status) query.status = filters.status;
    const cursor = Invoice.find(query).sort({ issuedAt: 1, _id: 1 }).lean().cursor();
    // eslint-disable-next-line no-restricted-syntax
    for await (const invoice of cursor) {
      yield {
        invoiceNumber: invoice.invoiceNumber,
        issuedAt: invoice.issuedAt,
        dueAt: invoice.dueAt,
        status: invoice.status,
        currency: invoice.currency,
        subtotalMinor: invoice.subtotalMinor,
        discountMinor: invoice.discountMinor,
        totalMinor: invoice.totalMinor,
        amountPaidMinor: invoice.amountPaidMinor,
        creditedMinor: invoice.creditedMinor,
        balanceMinor: invoice.balanceMinor,
        booking: invoice.booking,
        user: invoice.user,
        billingName: invoice.billingName,
        billingEmail: invoice.billingEmail,
        paidAt: invoice.paidAt,
        voidedAt: invoice.voidedAt,
      };
    }
  },
});

registerExporter({
  kind: 'accounting.credit-notes',
  permission: 'accounting.export',
  readPermission: 'accounting.read',
  description: 'Issued credit notes linked to invoices',
  filtersSchema: rangeFilters({
    currency: Joi.string().valid('USD', 'ZiG'),
    status: Joi.string().valid('issued', 'void'),
  }),
  columns: [
    'creditNoteNumber',
    'issuedAt',
    'status',
    'currency',
    'amountMinor',
    'reason',
    'invoice',
    'booking',
    'user',
    'voidedAt',
  ],
  async *iterate(filters = {}) {
    const query = {};
    if (filters.from || filters.to) {
      query.issuedAt = {};
      if (filters.from) query.issuedAt.$gte = new Date(filters.from);
      if (filters.to) query.issuedAt.$lt = new Date(filters.to);
    }
    if (filters.currency) query.currency = filters.currency;
    if (filters.status) query.status = filters.status;
    const cursor = CreditNote.find(query).sort({ issuedAt: 1, _id: 1 }).lean().cursor();
    // eslint-disable-next-line no-restricted-syntax
    for await (const note of cursor) {
      yield {
        creditNoteNumber: note.creditNoteNumber,
        issuedAt: note.issuedAt,
        status: note.status,
        currency: note.currency,
        amountMinor: note.amountMinor,
        reason: note.reason,
        invoice: note.invoice,
        booking: note.booking,
        user: note.user,
        voidedAt: note.voidedAt,
      };
    }
  },
});
