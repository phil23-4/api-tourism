const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { apiClientService } = require('../services');

const list = catchAsync(async (req, res) => {
  const apiClients = await apiClientService.listClients({
    active: req.query.active,
    scope: req.query.scope,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', apiClients });
});

const create = catchAsync(async (req, res) => {
  const result = await apiClientService.createClient({ actor: req.user, input: req.body, requestId: req.id });
  res.status(httpStatus.CREATED).json({ status: 'success', apiClient: result.client, clientSecret: result.secret });
});

const getOne = catchAsync(async (req, res) => {
  const apiClient = await apiClientService.getClient({ clientId: req.params.clientId });
  res.status(httpStatus.OK).json({ status: 'success', apiClient });
});

const update = catchAsync(async (req, res) => {
  const apiClient = await apiClientService.updateClient({
    clientId: req.params.clientId,
    updates: req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', apiClient });
});

const rotateSecret = catchAsync(async (req, res) => {
  const result = await apiClientService.rotateSecret({
    clientId: req.params.clientId,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', apiClient: result.client, clientSecret: result.secret });
});

const deactivate = catchAsync(async (req, res) => {
  const apiClient = await apiClientService.deactivateClient({
    clientId: req.params.clientId,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', apiClient });
});

const usage = catchAsync(async (req, res) => {
  const result = await apiClientService.getUsage({
    clientId: req.params.clientId,
    days: req.query.days,
  });
  res.status(httpStatus.OK).json({ status: 'success', usage: result });
});

const me = catchAsync(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', client: req.apiClient });
});

const myUsage = catchAsync(async (req, res) => {
  const result = await apiClientService.getUsage({
    clientId: req.apiClient.clientId,
    days: req.query.days,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', usage: result });
});

module.exports = { list, create, getOne, update, rotateSecret, deactivate, usage, me, myUsage };
