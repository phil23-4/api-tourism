const httpStatus = require('http-status');
const config = require('../config/config');
const ApiError = require('../utils/ApiError');
const { PayoutAccount, User } = require('../models');
const providers = require('./payments');
const stripeProvider = require('./payments/stripe.provider');
const auditService = require('./audit.service');

const isAdmin = (actor) => Boolean(actor && actor.role === 'admin');

const audit = (action, account, actor, requestId, metadata = {}) =>
  auditService.recordAuditSafe({
    action,
    resourceType: 'payout_account',
    resourceId: account._id,
    actor,
    requestId,
    metadata: {
      userId: account.user,
      provider: account.provider,
      providerAccountId: account.providerAccountId,
      status: account.status,
      ...metadata,
    },
  });

const providerForStripe = () => {
  if (!providers.isConfigured('stripe')) {
    throw new ApiError(
      httpStatus.SERVICE_UNAVAILABLE,
      'Stripe Connect is not configured',
      true,
      '',
      'PAYMENT_PROVIDER_NOT_CONFIGURED'
    );
  }
  return providers.getProvider('stripe');
};

const applyState = (account, state) => {
  Object.assign(account, {
    status: state.status,
    onboardingComplete: Boolean(state.onboardingComplete),
    chargesEnabled: Boolean(state.chargesEnabled),
    payoutsEnabled: Boolean(state.payoutsEnabled),
    detailsSubmitted: Boolean(state.detailsSubmitted),
    requirementsDue: state.requirementsDue || [],
    requirementsPastDue: state.requirementsPastDue || [],
    disabledReason: state.disabledReason || null,
    lastSyncedAt: new Date(),
  });
  return account.save();
};

const issueOnboardingLink = (account) =>
  providerForStripe().createConnectAccountLink({
    providerAccountId: account.providerAccountId,
    refreshUrl: config.payments.stripe.connect.refreshUrl,
    returnUrl: config.payments.stripe.connect.returnUrl,
  });

/**
 * Create (or reuse) a Stripe Connect Express account for the target user and
 * return a fresh hosted onboarding link.
 * @param {Object} actor - Authenticated user
 * @param {Object} payload - optional `user` id for an admin onboarding another user
 * @param {string} requestId
 * @returns {Promise<Object>}
 */
const startOnboarding = async (actor, payload = {}, requestId) => {
  const targetId = payload.user && String(payload.user) !== String(actor.id) ? payload.user : actor.id;
  if (String(targetId) !== String(actor.id) && !isAdmin(actor)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only an admin can onboard another user', true, '', 'FORBIDDEN');
  }
  const target = await User.findById(targetId);
  if (!target) throw new ApiError(httpStatus.NOT_FOUND, 'User not found', true, '', 'USER_NOT_FOUND');

  const provider = providerForStripe();
  let account = await PayoutAccount.findOne({ user: target._id, provider: 'stripe_connect' });
  if (!account) {
    const created = await provider.createConnectAccount({
      user: target,
      email: target.email,
      country: config.payments.stripe.connect.country,
    });
    account = new PayoutAccount({
      user: target._id,
      provider: 'stripe_connect',
      providerAccountId: created.providerAccountId,
      email: target.email,
      country: config.payments.stripe.connect.country,
      metadata: { initiatedBy: actor.id },
    });
    await applyState(account, created);
    await audit('payout_account.created', account, actor, requestId, { source: 'onboarding' });
  }

  const link = await issueOnboardingLink(account);
  await audit('payout_account.onboarding_started', account, actor, requestId, {
    onboardingExpiresAt: link.expiresAt,
  });
  return { account, onboardingUrl: link.url, expiresAt: link.expiresAt };
};

const getOwnedAccount = async (actor, accountId) => {
  const account = await PayoutAccount.findById(accountId);
  if (!account) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Payout account not found', true, '', 'PAYOUT_ACCOUNT_NOT_FOUND');
  }
  if (!isAdmin(actor) && account.user.toString() !== actor.id.toString()) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You do not own this payout account', true, '', 'FORBIDDEN');
  }
  return account;
};

const getMyAccount = async (actor) => {
  const account = await PayoutAccount.findOne({ user: actor.id, provider: 'stripe_connect' });
  if (!account) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Payout account not found', true, '', 'PAYOUT_ACCOUNT_NOT_FOUND');
  }
  return account;
};

const getAccount = (actor, accountId) => getOwnedAccount(actor, accountId);

const listAccounts = (filter, options) =>
  PayoutAccount.paginate(filter, {
    ...options,
    populate: 'user',
  });

const createOnboardingLink = async (actor, accountId, requestId) => {
  const account = await getOwnedAccount(actor, accountId);
  const link = await issueOnboardingLink(account);
  await audit('payout_account.onboarding_started', account, actor, requestId, {
    onboardingExpiresAt: link.expiresAt,
  });
  return { account, onboardingUrl: link.url, expiresAt: link.expiresAt };
};

const syncAccount = async (actor, accountId, requestId) => {
  const account = await getOwnedAccount(actor, accountId);
  const provider = providerForStripe();
  const state = await provider.retrieveConnectAccount(account.providerAccountId);
  const updated = await applyState(account, state);
  await audit('payout_account.updated', updated, actor, requestId, { source: 'sync' });
  return updated;
};

/**
 * Apply a Stripe `account.updated` webhook object to the stored account.
 * @param {Object} providerAccount
 * @param {string} requestId
 * @returns {Promise<PayoutAccount|null>}
 */
const applyAccountUpdate = async (providerAccount, requestId) => {
  if (!providerAccount || !providerAccount.id) return null;
  const account = await PayoutAccount.findOne({ providerAccountId: providerAccount.id });
  if (!account) return null;
  const state = stripeProvider.mapConnectAccount(providerAccount);
  await applyState(account, state);
  await audit('payout_account.updated', account, null, requestId, { source: 'webhook' });
  return account;
};

module.exports = {
  startOnboarding,
  getMyAccount,
  getAccount,
  listAccounts,
  createOnboardingLink,
  syncAccount,
  applyAccountUpdate,
};
