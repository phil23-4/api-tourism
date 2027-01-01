const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { outboundWebhookService } = require('../services');

const list = catchAsync(async (req, res) => {
  const webhooks = await outboundWebhookService.listEndpoints({
    active: req.query.active,
    event: req.query.event,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', webhooks });
});

const create = catchAsync(async (req, res) => {
  const result = await outboundWebhookService.createEndpoint({
    actor: req.user,
    input: req.body,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', webhook: result.webhook, secret: result.secret });
});

const getOne = catchAsync(async (req, res) => {
  const webhook = await outboundWebhookService.getEndpoint({ webhookId: req.params.webhookId });
  res.status(httpStatus.OK).json({ status: 'success', webhook });
});

const update = catchAsync(async (req, res) => {
  const webhook = await outboundWebhookService.updateEndpoint({
    webhookId: req.params.webhookId,
    updates: req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', webhook });
});

const rotateSecret = catchAsync(async (req, res) => {
  const result = await outboundWebhookService.rotateEndpointSecret({
    webhookId: req.params.webhookId,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', webhook: result.webhook, secret: result.secret });
});

const remove = catchAsync(async (req, res) => {
  await outboundWebhookService.deleteEndpoint({
    webhookId: req.params.webhookId,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.NO_CONTENT).send();
});

const listDeliveries = catchAsync(async (req, res) => {
  const deliveries = await outboundWebhookService.listDeliveries({
    webhookId: req.query.webhook,
    eventType: req.query.eventType,
    status: req.query.status,
    eventId: req.query.eventId,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', deliveries });
});

const getDelivery = catchAsync(async (req, res) => {
  const delivery = await outboundWebhookService.getDelivery({ deliveryId: req.params.deliveryId });
  res.status(httpStatus.OK).json({ status: 'success', delivery });
});

const retryDelivery = catchAsync(async (req, res) => {
  const delivery = await outboundWebhookService.retryDelivery({
    deliveryId: req.params.deliveryId,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', delivery });
});

module.exports = { list, create, getOne, update, rotateSecret, remove, listDeliveries, getDelivery, retryDelivery };
