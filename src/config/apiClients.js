const API_CLIENT_SCOPES = Object.freeze(['catalog:read', 'guides:read', 'usage:read']);

const API_CLIENT_SCOPE_SET = new Set(API_CLIENT_SCOPES);

const DEFAULT_API_CLIENT_SCOPES = Object.freeze(['catalog:read']);

module.exports = {
  API_CLIENT_SCOPES,
  API_CLIENT_SCOPE_SET,
  DEFAULT_API_CLIENT_SCOPES,
};
