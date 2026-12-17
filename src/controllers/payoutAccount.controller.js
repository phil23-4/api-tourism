const httpStatus = require('http-status');
const pick = require('../utils/pick');
const catchAsync = require('../utils/catchAsync');
const { payoutAccountService } = require('../services');

const startOnboarding = catchAsync(async (req, res) => {
  const result = await payoutAccountService.startOnboarding(req.user, req.body || {}, req.id);
  res.status(httpStatus.CREATED).json({
    status: 'success',
    account: result.account,
    onboardingUrl: result.onboardingUrl,
    expiresAt: result.expiresAt,
  });
});

const getMyAccount = catchAsync(async (req, res) => {
  const account = await payoutAccountService.getMyAccount(req.user);
  res.status(httpStatus.OK).json({ status: 'success', account });
});

const listAccounts = catchAsync(async (req, res) => {
  const filter = pick(req.query, ['status', 'provider', 'user']);
  const options = pick(req.query, ['sortBy', 'limit', 'page']);
  const accounts = await payoutAccountService.listAccounts(filter, options);
  res.status(httpStatus.OK).json({ status: 'success', accounts });
});

const getAccount = catchAsync(async (req, res) => {
  const account = await payoutAccountService.getAccount(req.user, req.params.accountId);
  res.status(httpStatus.OK).json({ status: 'success', account });
});

const createOnboardingLink = catchAsync(async (req, res) => {
  const result = await payoutAccountService.createOnboardingLink(req.user, req.params.accountId, req.id);
  res.status(httpStatus.OK).json({
    status: 'success',
    account: result.account,
    onboardingUrl: result.onboardingUrl,
    expiresAt: result.expiresAt,
  });
});

const syncAccount = catchAsync(async (req, res) => {
  const account = await payoutAccountService.syncAccount(req.user, req.params.accountId, req.id);
  res.status(httpStatus.OK).json({ status: 'success', account });
});

module.exports = {
  startOnboarding,
  getMyAccount,
  listAccounts,
  getAccount,
  createOnboardingLink,
  syncAccount,
};
