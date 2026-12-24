/* eslint-disable no-param-reassign */
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const { Booking, CreditNote, Invoice, InvoiceShareLink, Refund } = require('../models');
const ApiError = require('../utils/ApiError');
const { withTransaction } = require('../utils/transaction');
const auditService = require('./audit.service');
const { createOpaqueToken, hashOpaqueToken } = require('../utils/opaqueToken');

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ACTIVE_INVOICE_STATUSES = ['issued', 'partially_credited', 'credited', 'paid'];

const paidAmountForBooking = (booking) => {
  let external = booking.paidAmountMinor;
  if (external === null || external === undefined) {
    external = ['paid', 'partially_refunded', 'refunded'].includes(booking.paymentStatus) ? booking.totalPriceMinor : 0;
  }
  return Math.min(booking.totalPriceMinor, external + (booking.giftCardCreditMinor || 0));
};

const netPaidForBooking = (booking, refundedMinor = 0) =>
  Math.min(booking.totalPriceMinor, Math.max(0, paidAmountForBooking(booking) - refundedMinor));

const applyBalance = (invoice, amountPaidMinor, actor) => {
  invoice.amountPaidMinor = Math.min(invoice.totalMinor, Math.max(0, amountPaidMinor));
  invoice.balanceMinor = Math.max(0, invoice.totalMinor - invoice.amountPaidMinor - (invoice.creditedMinor || 0));
  if (invoice.status !== 'void') {
    if (invoice.balanceMinor <= 0) {
      if (invoice.creditedMinor >= invoice.totalMinor && invoice.creditedMinor > 0) invoice.status = 'credited';
      else if (invoice.creditedMinor > 0) invoice.status = 'partially_credited';
      else invoice.status = 'paid';
    } else if (invoice.creditedMinor > 0) {
      invoice.status = 'partially_credited';
    } else {
      invoice.status = 'issued';
    }
  }
  if (invoice.status === 'paid' && !invoice.paidAt) invoice.paidAt = new Date();
  invoice.updatedBy = actor ? actor._id || actor.id : null;
};

const succeededRefundTotal = async (bookingId, session = null) => {
  let aggregate = Refund.aggregate([
    { $match: { booking: bookingId, status: 'succeeded' } },
    { $group: { _id: null, total: { $sum: '$amountMinor' } } },
  ]);
  if (session) aggregate = aggregate.session(session);
  const rows = await aggregate;
  return rows.length ? rows[0].total : 0;
};

const getInvoice = async (invoiceId) => {
  const invoice = await Invoice.findById(invoiceId)
    .populate('booking', 'status paymentStatus departureDate partySize totalPriceMinor currency')
    .populate('user', 'username email');
  if (!invoice) throw new ApiError(httpStatus.NOT_FOUND, 'Invoice not found', true, '', 'INVOICE_NOT_FOUND');
  const creditNotes = await CreditNote.find({ invoice: invoice._id, status: 'issued' }).sort({ createdAt: 1 });
  return { invoice, creditNotes };
};

const listInvoices = async ({ status, currency, booking, user, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (status) filter.status = status;
  if (currency) filter.currency = currency;
  if (booking) filter.booking = booking;
  if (user) filter.user = user;
  const [results, totalResults] = await Promise.all([
    Invoice.find(filter)
      .sort({ issuedAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .populate('booking', 'status paymentStatus departureDate totalPriceMinor currency')
      .populate('user', 'username email'),
    Invoice.countDocuments(filter),
  ]);
  return { results, page: safePage, limit: safeLimit, totalPages: Math.ceil(totalResults / safeLimit), totalResults };
};

const issueInvoice = async ({ bookingId, dueAt = null, actor, requestId = null }) => {
  const booking = await Booking.findById(bookingId).populate('tour', 'name').populate('user', 'username email');
  if (!booking) throw new ApiError(httpStatus.NOT_FOUND, 'Booking not found', true, '', 'BOOKING_NOT_FOUND');
  if (await Invoice.exists({ booking: booking._id, status: { $ne: 'void' } })) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'An active invoice already exists for this booking',
      true,
      '',
      'INVOICE_ALREADY_EXISTS'
    );
  }
  const subtotalMinor =
    booking.subtotalMinor !== null && booking.subtotalMinor !== undefined
      ? booking.subtotalMinor
      : booking.totalPriceMinor + (booking.promoDiscountMinor || 0);
  const discountMinor = booking.promoDiscountMinor || 0;
  const totalMinor = booking.totalPriceMinor;
  const lines = [
    {
      description: booking.tour && booking.tour.name ? `Tour booking: ${booking.tour.name}` : `Tour booking ${booking._id}`,
      quantity: booking.partySize,
      unitAmountMinor: booking.unitPriceMinor,
      totalMinor: subtotalMinor,
      kind: 'service',
    },
  ];
  if (discountMinor > 0) {
    lines.push({
      description: 'Promotional discount',
      quantity: 1,
      unitAmountMinor: -discountMinor,
      totalMinor: -discountMinor,
      kind: 'discount',
    });
  }
  const invoiceId = new mongoose.Types.ObjectId();
  const issuedAt = new Date();
  const due = dueAt ? new Date(dueAt) : new Date(issuedAt.getTime() + 14 * MS_PER_DAY);
  if (Number.isNaN(due.getTime())) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Invalid invoice due date', true, '', 'INVOICE_DUE_DATE_INVALID');
  }
  const refundedMinor = await succeededRefundTotal(booking._id);
  const amountPaidMinor = netPaidForBooking(booking, refundedMinor);
  let invoice;
  try {
    invoice = await Invoice.create({
      _id: invoiceId,
      invoiceNumber: `INV-${issuedAt.toISOString().slice(0, 10).replace(/-/g, '')}-${invoiceId
        .toHexString()
        .slice(-8)
        .toUpperCase()}`,
      booking: booking._id,
      user: booking.user._id || booking.user,
      currency: booking.currency,
      status: 'issued',
      subtotalMinor,
      discountMinor,
      totalMinor,
      amountPaidMinor,
      creditedMinor: 0,
      balanceMinor: Math.max(0, totalMinor - amountPaidMinor),
      lines,
      billingName: booking.user && booking.user.username ? booking.user.username : null,
      billingEmail: booking.user && booking.user.email ? booking.user.email : null,
      dueAt: due,
      issuedAt,
      createdBy: actor ? actor._id || actor.id : null,
      updatedBy: actor ? actor._id || actor.id : null,
    });
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'An active invoice already exists for this booking',
        true,
        '',
        'INVOICE_ALREADY_EXISTS'
      );
    }
    throw error;
  }
  applyBalance(invoice, amountPaidMinor, actor);
  await invoice.save();
  await auditService.recordAuditSafe({
    action: 'invoice.issued',
    resourceType: 'invoice',
    resourceId: invoice._id,
    actor,
    requestId,
    metadata: { invoiceNumber: invoice.invoiceNumber, booking: booking._id, totalMinor, currency: invoice.currency },
  });
  return invoice;
};

const voidInvoice = async ({ invoiceId, reason = null, actor, requestId = null }) => {
  const invoice = await Invoice.findById(invoiceId);
  if (!invoice) throw new ApiError(httpStatus.NOT_FOUND, 'Invoice not found', true, '', 'INVOICE_NOT_FOUND');
  if (invoice.status === 'void') return invoice;
  if (invoice.amountPaidMinor > 0 || invoice.creditedMinor > 0) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'An invoice with payments or credits cannot be voided',
      true,
      '',
      'INVOICE_HAS_PAYMENTS'
    );
  }
  const voided = await Invoice.findOneAndUpdate(
    {
      _id: invoice._id,
      status: { $ne: 'void' },
      amountPaidMinor: 0,
      creditedMinor: 0,
    },
    {
      $set: {
        status: 'void',
        voidedAt: new Date(),
        voidReason: reason,
        updatedBy: actor ? actor._id || actor.id : null,
      },
    },
    { returnDocument: 'after' }
  );
  if (!voided) {
    const current = await Invoice.findById(invoiceId);
    if (current && current.status === 'void') return current;
    throw new ApiError(
      httpStatus.CONFLICT,
      'An invoice with payments or credits cannot be voided',
      true,
      '',
      'INVOICE_HAS_PAYMENTS'
    );
  }
  await auditService.recordAuditSafe({
    action: 'invoice.voided',
    resourceType: 'invoice',
    resourceId: voided._id,
    actor,
    requestId,
    reason,
    metadata: { invoiceNumber: voided.invoiceNumber },
  });
  return voided;
};

const issueCreditNote = async ({ invoiceId, amountMinor, reason, actor, requestId = null }) => {
  const result = await withTransaction(async (session) => {
    const invoice = await Invoice.findById(invoiceId).session(session);
    if (!invoice) throw new ApiError(httpStatus.NOT_FOUND, 'Invoice not found', true, '', 'INVOICE_NOT_FOUND');
    if (invoice.status === 'void') {
      throw new ApiError(httpStatus.CONFLICT, 'A void invoice cannot be credited', true, '', 'INVOICE_VOID');
    }
    const available = invoice.totalMinor - (invoice.creditedMinor || 0);
    if (!Number.isInteger(amountMinor) || amountMinor < 1 || amountMinor > available) {
      throw new ApiError(
        httpStatus.CONFLICT,
        `Credit amount must be between 1 and ${available} minor units`,
        true,
        '',
        'CREDIT_NOTE_EXCEEDS_INVOICE'
      );
    }

    const updatedInvoice = await Invoice.findOneAndUpdate(
      {
        _id: invoice._id,
        status: { $ne: 'void' },
        $expr: {
          $gte: [{ $subtract: ['$totalMinor', { $ifNull: ['$creditedMinor', 0] }] }, amountMinor],
        },
      },
      {
        $inc: { creditedMinor: amountMinor },
        $set: { updatedBy: actor ? actor._id || actor.id : null },
      },
      { session, returnDocument: 'after' }
    );
    if (!updatedInvoice) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'Credit note exceeds the uncredited invoice total',
        true,
        '',
        'CREDIT_NOTE_EXCEEDS_INVOICE'
      );
    }

    const now = new Date();
    const creditNoteId = new mongoose.Types.ObjectId();
    const [creditNote] = await CreditNote.create(
      [
        {
          _id: creditNoteId,
          creditNoteNumber: `CN-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${creditNoteId
            .toHexString()
            .slice(-8)
            .toUpperCase()}`,
          invoice: invoice._id,
          booking: invoice.booking,
          user: invoice.user,
          currency: invoice.currency,
          amountMinor,
          reason,
          source: 'manual',
          issuedAt: now,
          createdBy: actor ? actor._id || actor.id : null,
        },
      ],
      { session }
    );
    applyBalance(updatedInvoice, updatedInvoice.amountPaidMinor || 0, actor);
    await updatedInvoice.save({ session });
    return { creditNote, invoice: updatedInvoice };
  });

  const { creditNote, invoice } = result;
  await auditService.recordAuditSafe({
    action: 'credit_note.issued',
    resourceType: 'credit_note',
    resourceId: creditNote._id,
    actor,
    requestId,
    metadata: {
      creditNoteNumber: creditNote.creditNoteNumber,
      invoice: invoice._id,
      invoiceNumber: invoice.invoiceNumber,
      amountMinor,
      currency: invoice.currency,
    },
  });
  return { creditNote, invoice };
};

const refreshForBookingInSession = async ({ bookingId, actor = null, session }) => {
  const booking = await Booking.findById(bookingId).session(session);
  if (!booking) return null;
  const refundedMinor = await succeededRefundTotal(bookingId, session);
  const amountPaidMinor = netPaidForBooking(booking, refundedMinor);
  const invoices = await Invoice.find({
    booking: bookingId,
    status: { $in: ACTIVE_INVOICE_STATUSES },
  }).session(session);
  if (!invoices.length) return null;
  let latest = null;
  await invoices.reduce(
    (promise, invoice) =>
      promise.then(async () => {
        applyBalance(invoice, amountPaidMinor, actor);
        await invoice.save({ session });
        latest = invoice;
      }),
    Promise.resolve()
  );
  return latest;
};

const refreshForBooking = async ({ bookingId, actor = null }) =>
  withTransaction((session) => refreshForBookingInSession({ bookingId, actor, session }));

/**
 * Called inside the refund-completion transaction. It records a refund-linked
 * credit note (at most the invoice's remaining uncredited amount) and then
 * refreshes the invoice from net payments and succeeded refunds.
 */
const applyCompletedRefund = async ({ refund, actor = null, session = null }) => {
  if (!session) throw new Error('applyCompletedRefund requires a transaction session');
  const invoice = await Invoice.findOne({
    booking: refund.booking,
    status: { $in: ACTIVE_INVOICE_STATUSES },
  }).session(session);
  if (!invoice) return null;

  let creditNote = await CreditNote.findOne({ refund: refund._id }).session(session);
  if (!creditNote) {
    const creditMinor = Math.min(refund.amountMinor, Math.max(0, invoice.totalMinor - (invoice.creditedMinor || 0)));
    if (creditMinor > 0) {
      const updatedInvoice = await Invoice.findOneAndUpdate(
        {
          _id: invoice._id,
          status: { $in: ACTIVE_INVOICE_STATUSES },
          $expr: {
            $gte: [{ $subtract: ['$totalMinor', { $ifNull: ['$creditedMinor', 0] }] }, creditMinor],
          },
        },
        {
          $inc: { creditedMinor: creditMinor },
          $set: { updatedBy: actor ? actor._id || actor.id : null },
        },
        { session, returnDocument: 'after' }
      );
      if (!updatedInvoice) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Invoice changed while recording a refund credit note',
          true,
          '',
          'INVOICE_CREDIT_CONFLICT'
        );
      }
      const now = new Date();
      const creditNoteId = new mongoose.Types.ObjectId();
      [creditNote] = await CreditNote.create(
        [
          {
            _id: creditNoteId,
            creditNoteNumber: `CN-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${creditNoteId
              .toHexString()
              .slice(-8)
              .toUpperCase()}`,
            invoice: invoice._id,
            booking: invoice.booking,
            user: invoice.user,
            currency: invoice.currency,
            amountMinor: creditMinor,
            reason: `Refund ${refund.reference}`,
            source: 'refund',
            refund: refund._id,
            issuedAt: now,
            createdBy: actor ? actor._id || actor.id : null,
          },
        ],
        { session }
      );
    }
  }

  await refreshForBookingInSession({ bookingId: refund.booking, actor, session });
  return creditNote || null;
};

const creditNoteView = (note) => ({
  creditNoteNumber: note.creditNoteNumber,
  amountMinor: note.amountMinor,
  currency: note.currency,
  reason: note.reason,
  status: note.status,
  issuedAt: note.issuedAt,
  voidedAt: note.voidedAt,
});

const travellerInvoiceView = (invoice, creditNotes = [], { includeBillingEmail = true } = {}) => ({
  id: String(invoice._id),
  invoiceNumber: invoice.invoiceNumber,
  booking: String(invoice.booking && invoice.booking._id ? invoice.booking._id : invoice.booking),
  currency: invoice.currency,
  status: invoice.status,
  subtotalMinor: invoice.subtotalMinor,
  discountMinor: invoice.discountMinor,
  totalMinor: invoice.totalMinor,
  amountPaidMinor: invoice.amountPaidMinor,
  creditedMinor: invoice.creditedMinor,
  balanceMinor: invoice.balanceMinor,
  lines: (invoice.lines || []).map((line) => ({
    description: line.description,
    quantity: line.quantity,
    unitAmountMinor: line.unitAmountMinor,
    totalMinor: line.totalMinor,
    kind: line.kind,
  })),
  billingName: invoice.billingName,
  ...(includeBillingEmail ? { billingEmail: invoice.billingEmail } : {}),
  dueAt: invoice.dueAt,
  issuedAt: invoice.issuedAt,
  paidAt: invoice.paidAt,
  voidedAt: invoice.voidedAt,
  creditNotes: creditNotes.map(creditNoteView),
});

const ownedInvoice = async ({ invoiceId, userId }) => {
  const invoice = await Invoice.findOne({ _id: invoiceId, user: userId });
  if (!invoice) throw new ApiError(httpStatus.NOT_FOUND, 'Invoice not found', true, '', 'INVOICE_NOT_FOUND');
  return invoice;
};

const getTravellerInvoice = async ({ invoiceId, userId }) => {
  const invoice = await ownedInvoice({ invoiceId, userId });
  const creditNotes = await CreditNote.find({ invoice: invoice._id, status: 'issued' }).sort({ createdAt: 1 });
  return { invoice: travellerInvoiceView(invoice, creditNotes) };
};

const listTravellerInvoices = async ({ userId, status, currency, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = { user: userId };
  if (status) filter.status = status;
  if (currency) filter.currency = currency;
  const [results, totalResults] = await Promise.all([
    Invoice.find(filter)
      .sort({ issuedAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit),
    Invoice.countDocuments(filter),
  ]);
  return {
    results: results.map((invoice) => travellerInvoiceView(invoice)),
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const shareLinkView = (link, now = new Date()) => ({
  id: String(link._id),
  invoiceId: String(link.invoice),
  expiresAt: link.expiresAt,
  revokedAt: link.revokedAt,
  createdAt: link.createdAt,
  active: !link.revokedAt && link.expiresAt > now,
});

const createInvoiceShareLink = async ({ invoiceId, userId, expiresInDays = 30, actor, requestId = null }) => {
  const invoice = await ownedInvoice({ invoiceId, userId });
  const token = createOpaqueToken();
  const expiresAt = new Date(Date.now() + expiresInDays * MS_PER_DAY);
  const link = await InvoiceShareLink.create({
    invoice: invoice._id,
    tokenHash: hashOpaqueToken(token),
    expiresAt,
    createdBy: actor ? actor._id || actor.id : userId,
  });
  await auditService.recordAuditSafe({
    action: 'invoice.share_created',
    resourceType: 'invoice_share_link',
    resourceId: link._id,
    actor,
    requestId,
    metadata: { invoice: invoice._id, invoiceNumber: invoice.invoiceNumber, expiresAt },
  });
  return { ...shareLinkView(link), token };
};

const listInvoiceShareLinks = async ({ invoiceId, userId }) => {
  await ownedInvoice({ invoiceId, userId });
  const links = await InvoiceShareLink.find({ invoice: invoiceId }).sort({ createdAt: -1, _id: -1 });
  const now = new Date();
  return { results: links.map((link) => shareLinkView(link, now)) };
};

const revokeInvoiceShareLink = async ({ invoiceId, userId, linkId, actor, requestId = null }) => {
  const invoice = await ownedInvoice({ invoiceId, userId });
  const link = await InvoiceShareLink.findOne({ _id: linkId, invoice: invoice._id });
  if (!link) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Invoice share link not found', true, '', 'INVOICE_SHARE_NOT_FOUND');
  }
  if (!link.revokedAt) {
    link.revokedAt = new Date();
    await link.save();
    await auditService.recordAuditSafe({
      action: 'invoice.share_revoked',
      resourceType: 'invoice_share_link',
      resourceId: link._id,
      actor,
      requestId,
      metadata: { invoice: invoice._id, invoiceNumber: invoice.invoiceNumber },
    });
  }
  return shareLinkView(link);
};

const getSharedInvoiceByToken = async ({ token }) => {
  const now = new Date();
  const link = await InvoiceShareLink.findOne({
    tokenHash: hashOpaqueToken(token),
    revokedAt: null,
    expiresAt: { $gt: now },
  });
  if (!link) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Invoice share link not found', true, '', 'INVOICE_SHARE_NOT_FOUND');
  }
  const invoice = await Invoice.findById(link.invoice);
  if (!invoice) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Invoice share link not found', true, '', 'INVOICE_SHARE_NOT_FOUND');
  }
  const creditNotes = await CreditNote.find({ invoice: invoice._id, status: 'issued' }).sort({ createdAt: 1 });
  const invoiceView = travellerInvoiceView(invoice, creditNotes, { includeBillingEmail: false });
  delete invoiceView.id;
  delete invoiceView.booking;
  return {
    invoice: invoiceView,
    share: { expiresAt: link.expiresAt },
  };
};

module.exports = {
  paidAmountForBooking,
  getInvoice,
  listInvoices,
  issueInvoice,
  voidInvoice,
  issueCreditNote,
  refreshForBooking,
  applyCompletedRefund,
  getTravellerInvoice,
  listTravellerInvoices,
  createInvoiceShareLink,
  listInvoiceShareLinks,
  revokeInvoiceShareLink,
  getSharedInvoiceByToken,
};
