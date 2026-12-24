const http = require('http');
const config = require('../config/config');

/**
 * Create the API HTTP server with explicit socket/header timeouts. An edge
 * proxy should have slightly longer read/send timeouts so the app's timeout is
 * the inner bound rather than being silently cut short.
 */
const createHttpServer = (app) => {
  const server = http.createServer(app);
  server.requestTimeout = config.http.requestTimeoutMs;
  server.headersTimeout = config.http.headersTimeoutMs;
  server.keepAliveTimeout = config.http.keepAliveTimeoutMs;
  server.maxHeadersCount = config.http.maxHeadersCount;
  return server;
};

module.exports = { createHttpServer };
