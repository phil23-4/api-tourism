const auth = require('./auth');

/**
 * Authenticate when an Authorization header is present, otherwise continue as
 * an anonymous caller. An invalid supplied credential is still rejected.
 */
module.exports = (req, res, next) => {
  if (!req.headers.authorization) return next();
  return auth()(req, res, next);
};
