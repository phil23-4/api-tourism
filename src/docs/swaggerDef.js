const { version } = require('../../package.json');
const config = require('../config/config');

const v2ServerUrl = config.openapi.serverUrl.replace(/\/v1\/?$/, '/v2');

const swaggerDef = {
  openapi: '3.0.0',
  info: {
    title: 'Zim Tourism API',
    version,
    description: [
      'REST API for Zimbabwe tourism: destinations, attractions, guided tours, reviews, and user profiles.',
      '',
      'Register with `POST /auth/register` (which emails next steps and never',
      'issues tokens), then authenticate with `POST /auth/login` and send',
      '`Authorization: Bearer <accessToken>` on protected routes. Access tokens are',
      'short-lived; rotate them with `POST /auth/refresh-tokens`.',
      '',
      'This interactive spec covers authentication, users, profiles, content, bookings,',
      'payments, refunds, payouts, restore requests, and audit events. The repository file',
      '`docs/API.md` is the complete reference and documents response shapes and edge cases in detail.',
      '',
      'Every JSON route is also mounted under `/v2`, which normalizes responses to',
      '`{ status: "success", data, meta? }` and errors to `{ status: "fail" | "error", error: { code, message, details? } }`.',
      'List endpoints accept `page`/`limit` (offset) or `pagination=cursor` plus an opaque `cursor` for keyset pagination.',
    ].join('\n'),
    license: {
      name: 'MIT',
      url: 'https://github.com/phil23-4/api-tourism/blob/master/LICENSE',
    },
    contact: {
      name: 'Phillip Francis Chapita',
      email: 'francis@phillipchapita.com',
    },
  },
  servers: [
    {
      url: config.openapi.serverUrl,
      description: 'Configured API server (v1 response envelopes)',
    },
    ...(v2ServerUrl !== config.openapi.serverUrl
      ? [{ url: v2ServerUrl, description: 'Same routes with the normalized v2 envelope' }]
      : []),
  ],
  tags: [
    { name: 'Auth', description: 'Registration, login, tokens, and account recovery' },
    { name: 'Users', description: 'User management and self-service endpoints' },
    { name: 'Profiles', description: 'One profile per user, owner-only access' },
    { name: 'Destinations', description: 'Top-level tourism destinations' },
    { name: 'Attractions', description: 'Attractions, categories, statistics, and geo search' },
    { name: 'Tours', description: 'Guided tours, statistics, monthly plans, and geo search' },
    { name: 'Reviews', description: 'Ratings for tours and attractions' },
    { name: 'Bookings', description: 'Departure capacity, holds, and booking lifecycle' },
    { name: 'Notifications', description: 'Email preferences and signed unsubscribe links' },
    { name: 'Privacy', description: 'Consent records, data-subject access exports, and erasure requests' },
    { name: 'Payments', description: 'Stripe and Paynow charges, webhooks, refunds, and the payment ledger' },
    { name: 'Payouts', description: 'Guide and operator payouts through Stripe Connect or local rails' },
    { name: 'Webhooks', description: 'Raw-body, signature-verified provider callbacks' },
    { name: 'Restore', description: 'Owner-initiated, admin-approved restoration of deleted records' },
    { name: 'Audit', description: 'Append-only administrative audit trail' },
    { name: 'Admin', description: 'Admin dashboard summary and activity feed' },
    { name: 'Operations', description: 'Read surfaces, bulk operations, approvals, and asynchronous exports' },
    { name: 'Security', description: 'MFA, admin IP allowlist, session policy, and audit controls' },
    { name: 'Roles', description: 'Built-in and custom role management' },
    { name: 'Analytics', description: 'Revenue, conversion, refund, and guide-earnings reporting' },
    { name: 'Support', description: 'Public support intake and requester access' },
    { name: 'Invoices', description: 'Traveller invoice access and share links' },
    { name: 'Gift cards', description: 'Public gift-card purchase and balance' },
    { name: 'Discovery', description: 'Search autocomplete, similar tours, saved lists, and recently viewed history' },
    { name: 'Guides', description: 'Guide and operator profiles and verification' },
    { name: 'Partner API', description: 'OAuth client-credentials tokens, scopes, quotas, and per-client usage' },
    { name: 'Outbound webhooks', description: 'Signed outbound webhook endpoints, deliveries, retries, and event log' },
    { name: 'Legal', description: 'Versioned legal documents, platform settings, and policy acceptance evidence' },
  ],
};

module.exports = swaggerDef;
