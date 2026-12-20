const Joi = require('joi');
const { objectId } = require('./custom.validation');

const list = {
  query: Joi.object().keys({
    cursor: Joi.string().trim().max(512),
    limit: Joi.number().integer().min(1).max(50),
  }),
};

const markRead = {
  params: Joi.object().keys({
    announcementId: Joi.string().custom(objectId).required(),
  }),
};

module.exports = { list, markRead };
