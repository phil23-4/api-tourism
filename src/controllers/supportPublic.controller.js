const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { supportPublicService } = require('../services');

const accessToken = (req) => req.get('X-Support-Access-Token') || null;

const create = catchAsync(async (req, res) => {
  const result = await supportPublicService.createPublicTicket({
    payload: req.body,
    user: req.user || null,
    requestId: req.id,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.CREATED).json({ status: 'success', ...result });
});

const get = catchAsync(async (req, res) => {
  const result = await supportPublicService.getPublicTicket({
    ticketId: req.params.ticketId,
    token: accessToken(req),
    user: req.user || null,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

const reply = catchAsync(async (req, res) => {
  const result = await supportPublicService.replyToPublicTicket({
    ticketId: req.params.ticketId,
    token: accessToken(req),
    user: req.user || null,
    body: req.body.body,
    requestId: req.id,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.CREATED).json({ status: 'success', ...result });
});

module.exports = { create, get, reply };
