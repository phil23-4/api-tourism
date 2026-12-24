/* eslint-disable no-await-in-loop, no-restricted-syntax */
const crypto = require('crypto');
const httpStatus = require('http-status');
const {
  LedgerEntry,
  Payment,
  Payout,
  ReconciliationException,
  ReconciliationRun,
  Refund,
  SettlementEntry,
  SettlementReport,
} = require('../models');
const ApiError = require('../utils/ApiError');
const { parseReconciliationCsv } = require('../utils/reconciliationCsv');
const auditService = require('./audit.service');
const ledgerService = require('./ledger.service');

const PAYOUT_PROVIDER = { stripe: 'stripe_connect', paynow: 'paynow' };
const SETTLED_PAYMENT = ['succeeded', 'partially_refunded', 'refunded'];
const PENDING_PAYMENT = ['requires_payment', 'requires_action', 'processing', 'requires_capture', 'requires_reconciliation'];
const STATUS_MATCHES = {
  payment: {
    settled: SETTLED_PAYMENT,
    pending: PENDING_PAYMENT,
    failed: ['failed', 'cancelled'],
    reversed: ['partially_refunded', 'refunded'],
  },
  refund: {
    settled: ['succeeded'],
    pending: ['pending', 'requires_reconciliation'],
    failed: ['failed'],
    reversed: ['failed'],
  },
  payout: {
    settled: ['paid'],
    pending: ['pending', 'processing'],
    failed: ['failed'],
    reversed: ['partially_reversed', 'failed'],
  },
};

const hashEntries = (provider, periodStart, periodEnd, entries) => {
  const canonical = entries
    .map((entry) => ({
      providerTransactionId: entry.providerTransactionId,
      type: entry.type,
      amountMinor: entry.amountMinor,
      currency: entry.currency,
      status: entry.status,
      occurredAt: new Date(entry.occurredAt).toISOString(),
      feeMinor: entry.feeMinor || 0,
      reference: entry.reference || null,
    }))
    .sort((left, right) =>
      `${left.type}:${left.providerTransactionId}`.localeCompare(`${right.type}:${right.providerTransactionId}`)
    );
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        provider,
        periodStart: new Date(periodStart).toISOString(),
        periodEnd: new Date(periodEnd).toISOString(),
        canonical,
      })
    )
    .digest('hex');
};

const importReport = async ({ payload, actor, requestId = null }) => {
  const periodStart = new Date(payload.periodStart);
  const periodEnd = new Date(payload.periodEnd);
  if (Number.isNaN(periodStart.getTime()) || Number.isNaN(periodEnd.getTime()) || periodStart >= periodEnd) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'periodStart must be before periodEnd',
      true,
      '',
      'SETTLEMENT_PERIOD_INVALID'
    );
  }
  const checksum = hashEntries(payload.provider, periodStart, periodEnd, payload.entries);
  const reportKey = `${payload.provider}:${periodStart.toISOString()}:${periodEnd.toISOString()}:${checksum}`;
  if (await SettlementReport.exists({ reportKey })) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'This settlement report has already been imported',
      true,
      '',
      'SETTLEMENT_REPORT_DUPLICATE'
    );
  }
  let report;
  try {
    report = await SettlementReport.create({
      reportKey,
      provider: payload.provider,
      periodStart,
      periodEnd,
      source: payload.source || 'manual',
      rowCount: payload.entries.length,
      checksum,
      fileSha256: payload.fileSha256 || null,
      status: 'imported',
      importedBy: actor ? actor._id || actor.id : null,
      importedAt: new Date(),
      metadata: payload.metadata || {},
    });
    await SettlementEntry.insertMany(
      payload.entries.map((entry) => ({
        report: report._id,
        provider: payload.provider,
        providerTransactionId: entry.providerTransactionId,
        type: entry.type,
        amountMinor: entry.amountMinor,
        currency: entry.currency,
        status: entry.status,
        occurredAt: new Date(entry.occurredAt),
        feeMinor: entry.feeMinor || 0,
        reference: entry.reference || null,
        metadata: entry.metadata || {},
      }))
    );
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'This settlement report has already been imported',
        true,
        '',
        'SETTLEMENT_REPORT_DUPLICATE'
      );
    }
    throw error;
  }
  await ledgerService.postProviderFees({ actor });
  await auditService.recordAuditSafe({
    action: 'reconciliation.imported',
    resourceType: 'settlement_report',
    resourceId: report._id,
    actor,
    requestId,
    metadata: { provider: report.provider, rowCount: report.rowCount, periodStart, periodEnd },
  });
  return report;
};

const importCsvReport = async ({ file, provider, periodStart, periodEnd, source = null, actor, requestId = null }) => {
  if (!file || !file.buffer) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'A CSV file is required in the file field',
      true,
      '',
      'RECONCILIATION_CSV_FILE_REQUIRED'
    );
  }
  const parsed = parseReconciliationCsv({
    buffer: file.buffer,
    provider,
    periodStart,
    periodEnd,
  });
  return importReport({
    payload: {
      provider,
      periodStart: parsed.periodStart,
      periodEnd: parsed.periodEnd,
      source: source || 'csv-upload',
      entries: parsed.entries,
      fileSha256: parsed.fileSha256,
      metadata: { sourceFormat: 'csv' },
    },
    actor,
    requestId,
  });
};

const getReport = async (reportId) => {
  const report = await SettlementReport.findById(reportId).populate('importedBy', 'username email');
  if (!report)
    throw new ApiError(httpStatus.NOT_FOUND, 'Settlement report not found', true, '', 'SETTLEMENT_REPORT_NOT_FOUND');
  return report;
};

const listReports = async ({ provider, status, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (provider) filter.provider = provider;
  if (status) filter.status = status;
  const [results, totalResults] = await Promise.all([
    SettlementReport.find(filter)
      .sort({ importedAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit),
    SettlementReport.countDocuments(filter),
  ]);
  return { results, page: safePage, limit: safeLimit, totalPages: Math.ceil(totalResults / safeLimit), totalResults };
};

const getRun = async (runId) => {
  const run = await ReconciliationRun.findById(runId).populate('report').populate('startedBy', 'username email');
  if (!run)
    throw new ApiError(httpStatus.NOT_FOUND, 'Reconciliation run not found', true, '', 'RECONCILIATION_RUN_NOT_FOUND');
  return run;
};

const listRuns = async ({ status, provider, report, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (status) filter.status = status;
  if (provider) filter.provider = provider;
  if (report) filter.report = report;
  const [results, totalResults] = await Promise.all([
    ReconciliationRun.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .populate('report', 'provider periodStart periodEnd rowCount'),
    ReconciliationRun.countDocuments(filter),
  ]);
  return { results, page: safePage, limit: safeLimit, totalPages: Math.ceil(totalResults / safeLimit), totalResults };
};

const listExceptions = async ({ status, code, run, provider, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (status) filter.status = status;
  if (code) filter.code = code;
  if (run) filter.run = run;
  if (provider) filter.provider = provider;
  const [results, totalResults] = await Promise.all([
    ReconciliationException.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .populate('payment refund payout')
      .populate('resolvedBy', 'username email'),
    ReconciliationException.countDocuments(filter),
  ]);
  return { results, page: safePage, limit: safeLimit, totalPages: Math.ceil(totalResults / safeLimit), totalResults };
};

const getException = async (exceptionId) => {
  const exception = await ReconciliationException.findById(exceptionId)
    .populate('run')
    .populate('resolvedBy', 'username email');
  if (!exception) {
    throw new ApiError(
      httpStatus.NOT_FOUND,
      'Reconciliation exception not found',
      true,
      '',
      'RECONCILIATION_EXCEPTION_NOT_FOUND'
    );
  }
  return exception;
};

const findLocalRecord = async (provider, entry) => {
  if (entry.type === 'payment') {
    const payment = await Payment.findOne({
      provider,
      $or: [
        { providerPaymentId: entry.providerTransactionId },
        { providerChargeId: entry.providerTransactionId },
        { providerReference: entry.providerTransactionId },
        { reference: entry.providerTransactionId },
      ],
    });
    return { record: payment, resourceField: 'payment', ledgerKey: payment ? `charge:${payment._id}` : null };
  }
  if (entry.type === 'refund') {
    const refund = await Refund.findOne({
      provider,
      $or: [{ providerRefundId: entry.providerTransactionId }, { reference: entry.providerTransactionId }],
    });
    return { record: refund, resourceField: 'refund', ledgerKey: refund ? `refund:${refund._id}` : null };
  }
  const payout = await Payout.findOne({
    provider: PAYOUT_PROVIDER[provider],
    $or: [{ providerTransferId: entry.providerTransactionId }, { reference: entry.providerTransactionId }],
  });
  return { record: payout, resourceField: 'payout', ledgerKey: payout ? `payout:${payout._id}` : null };
};

const localAmount = (type, record) => {
  if (type === 'payment') return record.receivedAmountMinor || record.amountMinor;
  return record.amountMinor;
};

const addException = (exceptions, context, payload) => {
  exceptions.push({
    run: context.run._id,
    report: context.report._id,
    provider: context.report.provider,
    type: payload.type,
    code: payload.code,
    providerTransactionId: payload.providerTransactionId || null,
    payment: payload.payment || null,
    refund: payload.refund || null,
    payout: payload.payout || null,
    amountMinor: payload.amountMinor || 0,
    currency: payload.currency || null,
    expectedAmountMinor: payload.expectedAmountMinor === undefined ? null : payload.expectedAmountMinor,
    actualAmountMinor: payload.actualAmountMinor === undefined ? null : payload.actualAmountMinor,
    description: payload.description,
    metadata: payload.metadata || {},
  });
};

const applyEntry = async (context, entry, exceptions, totals) => {
  const { report } = context;
  const currencyTotal = totals.get(entry.currency) || {
    currency: entry.currency,
    providerMinor: 0,
    localMinor: 0,
    differenceMinor: 0,
  };
  currencyTotal.providerMinor += entry.amountMinor;
  totals.set(entry.currency, currencyTotal);
  const match = await findLocalRecord(report.provider, entry);
  if (!match.record) {
    addException(exceptions, context, {
      type: entry.type,
      code: 'missing_local_record',
      providerTransactionId: entry.providerTransactionId,
      amountMinor: entry.amountMinor,
      currency: entry.currency,
      description: `Provider ${entry.type} ${entry.providerTransactionId} has no matching local record`,
    });
    return false;
  }
  const recordField = match.resourceField;
  const local = localAmount(entry.type, match.record);
  currencyTotal.localMinor += local;
  currencyTotal.differenceMinor = currencyTotal.providerMinor - currencyTotal.localMinor;
  let clean = true;
  if (match.record.currency !== entry.currency) {
    clean = false;
    addException(exceptions, context, {
      type: entry.type,
      code: 'currency_mismatch',
      providerTransactionId: entry.providerTransactionId,
      [recordField]: match.record._id,
      amountMinor: entry.amountMinor,
      currency: entry.currency,
      actualAmountMinor: local,
      description: `Provider currency ${entry.currency} differs from local ${match.record.currency}`,
    });
  }
  if (local !== entry.amountMinor) {
    clean = false;
    addException(exceptions, context, {
      type: entry.type,
      code: 'amount_mismatch',
      providerTransactionId: entry.providerTransactionId,
      [recordField]: match.record._id,
      amountMinor: entry.amountMinor,
      currency: entry.currency,
      expectedAmountMinor: entry.amountMinor,
      actualAmountMinor: local,
      description: `Provider amount ${entry.amountMinor} differs from local amount ${local}`,
    });
  }
  const allowedStatuses = STATUS_MATCHES[entry.type][entry.status] || [];
  if (!allowedStatuses.includes(match.record.status)) {
    clean = false;
    addException(exceptions, context, {
      type: entry.type,
      code: 'status_mismatch',
      providerTransactionId: entry.providerTransactionId,
      [recordField]: match.record._id,
      amountMinor: entry.amountMinor,
      currency: entry.currency,
      description: `Provider status ${entry.status} does not match local status ${match.record.status}`,
      metadata: { providerStatus: entry.status, localStatus: match.record.status },
    });
  }
  if (entry.status === 'settled' && match.ledgerKey && !(await LedgerEntry.exists({ dedupeKey: match.ledgerKey }))) {
    clean = false;
    addException(exceptions, context, {
      type: entry.type,
      code: 'missing_ledger_entry',
      providerTransactionId: entry.providerTransactionId,
      [recordField]: match.record._id,
      amountMinor: entry.amountMinor,
      currency: entry.currency,
      description: `Ledger entry ${match.ledgerKey} is missing for a settled provider record`,
      metadata: { ledgerKey: match.ledgerKey },
    });
  }
  return clean;
};

const findUnreportedLocals = async (report, entries) => {
  const reported = {
    payment: new Set(),
    refund: new Set(),
    payout: new Set(),
  };
  entries.forEach((entry) => {
    reported[entry.type].add(entry.providerTransactionId);
    if (entry.reference) reported[entry.type].add(entry.reference);
  });
  const exceptions = [];
  const period = { $gte: report.periodStart, $lt: report.periodEnd };
  const payments = await Payment.find({
    provider: report.provider,
    paidAt: period,
    status: { $in: SETTLED_PAYMENT },
  }).select(
    '_id payment providerPaymentId providerChargeId providerReference reference currency receivedAmountMinor amountMinor'
  );
  payments.forEach((payment) => {
    const known = [payment.providerPaymentId, payment.providerChargeId, payment.providerReference, payment.reference].some(
      (value) => value && reported.payment.has(String(value))
    );
    if (!known) {
      exceptions.push({
        type: 'payment',
        code: 'unreported_local_record',
        payment: payment._id,
        amountMinor: payment.receivedAmountMinor || payment.amountMinor,
        currency: payment.currency,
        description: `Local payment ${payment.reference} was not present in the provider settlement report`,
        metadata: { localStatus: 'paid' },
      });
    }
  });
  const refunds = await Refund.find({
    provider: report.provider,
    status: 'succeeded',
    processedAt: period,
  }).select('_id reference providerRefundId currency amountMinor');
  refunds.forEach((refund) => {
    const known = [refund.providerRefundId, refund.reference].some((value) => value && reported.refund.has(String(value)));
    if (!known) {
      exceptions.push({
        type: 'refund',
        code: 'unreported_local_record',
        refund: refund._id,
        providerTransactionId: refund.providerRefundId || refund.reference,
        amountMinor: refund.amountMinor,
        currency: refund.currency,
        description: `Local refund ${refund.reference} was not present in the provider settlement report`,
      });
    }
  });
  const payouts = await Payout.find({
    provider: PAYOUT_PROVIDER[report.provider],
    status: 'paid',
    processedAt: period,
  }).select('_id reference providerTransferId currency amountMinor');
  payouts.forEach((payout) => {
    const known = [payout.providerTransferId, payout.reference].some((value) => value && reported.payout.has(String(value)));
    if (!known) {
      exceptions.push({
        type: 'payout',
        code: 'unreported_local_record',
        payout: payout._id,
        providerTransactionId: payout.providerTransferId || payout.reference,
        amountMinor: payout.amountMinor,
        currency: payout.currency,
        description: `Local payout ${payout.reference} was not present in the provider settlement report`,
      });
    }
  });
  return exceptions;
};

const runReconciliation = async ({ reportId, includeUnreportedLocal = true, actor, requestId = null }) => {
  const report = await SettlementReport.findById(reportId);
  if (!report)
    throw new ApiError(httpStatus.NOT_FOUND, 'Settlement report not found', true, '', 'SETTLEMENT_REPORT_NOT_FOUND');
  const run = await ReconciliationRun.create({
    report: report._id,
    provider: report.provider,
    periodStart: report.periodStart,
    periodEnd: report.periodEnd,
    status: 'running',
    startedBy: actor ? actor._id || actor.id : null,
  });
  try {
    const entries = await SettlementEntry.find({ report: report._id }).sort({ occurredAt: 1, _id: 1 });
    const exceptions = [];
    const totals = new Map();
    let matchedCount = 0;
    for (const entry of entries) {
      const clean = await applyEntry({ run, report }, entry, exceptions, totals);
      if (clean) matchedCount += 1;
    }
    if (includeUnreportedLocal) {
      const unreported = await findUnreportedLocals(report, entries);
      unreported.forEach((exception) => addException(exceptions, { run, report }, exception));
    }
    if (exceptions.length) await ReconciliationException.insertMany(exceptions);
    const runTotals = [...totals.values()].map((row) => ({
      ...row,
      differenceMinor: row.providerMinor - row.localMinor,
    }));
    run.status = 'completed';
    run.rowCount = entries.length;
    run.matchedCount = matchedCount;
    run.exceptionCount = exceptions.length;
    run.totals = runTotals;
    run.completedAt = new Date();
    await run.save();
    report.status = 'processed';
    report.rowCount = entries.length;
    await report.save();
    await auditService.recordAuditSafe({
      action: 'reconciliation.run_completed',
      resourceType: 'reconciliation_run',
      resourceId: run._id,
      actor,
      requestId,
      metadata: {
        report: report._id,
        provider: report.provider,
        rowCount: entries.length,
        matchedCount,
        exceptionCount: exceptions.length,
      },
    });
    return run;
  } catch (error) {
    run.status = 'failed';
    run.error = String(error.message || error).slice(0, 500);
    run.completedAt = new Date();
    await run.save().catch(() => {});
    throw error;
  }
};

const resolveException = async ({ exceptionId, resolution, actor, requestId = null }) => {
  const exception = await ReconciliationException.findById(exceptionId);
  if (!exception) {
    throw new ApiError(
      httpStatus.NOT_FOUND,
      'Reconciliation exception not found',
      true,
      '',
      'RECONCILIATION_EXCEPTION_NOT_FOUND'
    );
  }
  if (exception.status === 'resolved') return exception;
  exception.status = 'resolved';
  exception.resolution = resolution;
  exception.resolvedBy = actor ? actor._id || actor.id : null;
  exception.resolvedAt = new Date();
  await exception.save();
  await auditService.recordAuditSafe({
    action: 'reconciliation.exception_resolved',
    resourceType: 'reconciliation_exception',
    resourceId: exception._id,
    actor,
    requestId,
    metadata: { run: exception.run, code: exception.code, resolution },
  });
  return exception;
};

module.exports = {
  importReport,
  importCsvReport,
  getReport,
  listReports,
  getRun,
  listRuns,
  listExceptions,
  getException,
  runReconciliation,
  resolveException,
};
