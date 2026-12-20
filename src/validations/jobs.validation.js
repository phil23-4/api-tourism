const Joi = require('joi');

const listJobs = {
  query: Joi.object().keys({
    status: Joi.string().valid('healthy', 'degraded', 'stale', 'running', 'never_run'),
  }),
};

const getJob = {
  params: Joi.object().keys({
    name: Joi.string().trim().min(1).max(100).required(),
  }),
};

module.exports = { listJobs, getJob };
