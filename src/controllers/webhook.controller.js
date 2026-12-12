const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { webhookService } = require('../services');

const stripe = catchAsync(async (req, res) => {
  const result = await webhookService.handleStripeWebhook({
    rawBody: req.body,
    signature: req.get('stripe-signature'),
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ received: true, replay: result.replay });
});

const paynow = catchAsync(async (req, res) => {
  await webhookService.handlePaynowWebhook({
    rawBody: req.body,
    requestId: req.id,
  });
  res.status(httpStatus.OK).send('OK');
});

module.exports = { stripe, paynow };
