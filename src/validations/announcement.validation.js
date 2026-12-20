const Joi = require('joi');
const { objectId } = require('./custom.validation');

const audience = Joi.object().keys({
  roles: Joi.array()
    .items(
      Joi.string()
        .trim()
        .pattern(/^[a-z][a-zA-Z0-9_-]{1,63}$/)
    )
    .unique()
    .default([]),
  userIds: Joi.array().items(Joi.string().custom(objectId)).unique().default([]),
});

const listAnnouncements = {
  query: Joi.object().keys({
    status: Joi.string().valid('draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed'),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const announcementId = {
  params: Joi.object().keys({
    announcementId: Joi.string().custom(objectId).required(),
  }),
};

const createAnnouncement = {
  body: Joi.object().keys({
    title: Joi.string().trim().min(1).max(200).required(),
    body: Joi.string().trim().min(1).max(50000).required(),
    audience: audience.default({}),
  }),
};

const updateAnnouncement = {
  ...announcementId,
  body: Joi.object()
    .keys({
      title: Joi.string().trim().min(1).max(200),
      body: Joi.string().trim().min(1).max(50000),
      audience,
    })
    .min(1),
};

const sendAnnouncement = {
  ...announcementId,
  body: Joi.object().keys({
    confirm: Joi.boolean().required(),
    scheduledAt: Joi.date().iso().allow(null),
  }),
};

module.exports = {
  listAnnouncements,
  announcementId,
  createAnnouncement,
  updateAnnouncement,
  sendAnnouncement,
};
