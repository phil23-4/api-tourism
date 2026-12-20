const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { announcementService } = require('../services');

const list = catchAsync(async (req, res) => {
  const announcements = await announcementService.listAnnouncements({
    status: req.query.status,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', announcements });
});

const get = catchAsync(async (req, res) => {
  const announcement = await announcementService.getAnnouncement(req.params.announcementId);
  res.status(httpStatus.OK).json({ status: 'success', announcement });
});

const create = catchAsync(async (req, res) => {
  const announcement = await announcementService.createAnnouncement({
    ...req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', announcement });
});

const update = catchAsync(async (req, res) => {
  const announcement = await announcementService.updateAnnouncement({
    announcementId: req.params.announcementId,
    updates: req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', announcement });
});

const preview = catchAsync(async (req, res) => {
  const result = await announcementService.previewAnnouncement({
    announcementId: req.params.announcementId,
  });
  res.status(httpStatus.OK).json({ status: 'success', preview: result });
});

const send = catchAsync(async (req, res) => {
  const announcement = await announcementService.sendAnnouncement({
    announcementId: req.params.announcementId,
    scheduledAt: req.body.scheduledAt || null,
    confirm: req.body.confirm,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.ACCEPTED).json({ status: 'success', announcement });
});

const cancel = catchAsync(async (req, res) => {
  const announcement = await announcementService.cancelAnnouncement({
    announcementId: req.params.announcementId,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', announcement });
});

module.exports = { list, get, create, update, preview, send, cancel };
