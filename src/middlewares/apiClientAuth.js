const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');
const apiClientService = require('../services/apiClient.service');

/**
 * Authenticate a partner API client using either an OAuth client-credentials
 * bearer token or an X-API-Key header, enforce scopes, quotas, and record
 * per-client usage.
 */
const apiClientAuth =
  (...requiredScopes) =>
  async (req, res, next) => {
    try {
      const authorization = req.get ? req.get('authorization') : req.headers.authorization;
      const apiKey = req.get ? req.get('x-api-key') : req.headers['x-api-key'];
      const { client, scopes } = await apiClientService.authenticateRequest({ authorization, apiKey });
      const startedAt = process.hrtime.bigint();
      await apiClientService.recordRequestStart(client);
      res.on('finish', () => {
        const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
        apiClientService.recordRequestFinish({ client, statusCode: res.statusCode, durationMs }).catch(() => {});
      });

      const missing = requiredScopes.filter((scope) => !scopes.includes(scope));
      if (missing.length) {
        throw new ApiError(
          httpStatus.FORBIDDEN,
          `Missing API client scope: ${missing.join(', ')}`,
          true,
          '',
          'INSUFFICIENT_SCOPE'
        );
      }
      await apiClientService.enforceQuota(client);
      req.apiClient = {
        id: client._id,
        clientId: client.clientId,
        name: client.name,
        scopes,
        quotaPerMinute: client.quotaPerMinute,
        quotaPerDay: client.quotaPerDay,
        active: client.active,
      };
      next();
    } catch (error) {
      next(error);
    }
  };

module.exports = apiClientAuth;
