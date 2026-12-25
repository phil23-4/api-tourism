const { startTracing, shutdownTracing } = require('./observability/tracing');
const { initSentry, shutdownSentry } = require('./observability/sentry');

// OpenTelemetry owns tracing and must start before Sentry detects its spans.
// Both must initialize before Express and Mongoose load.
startTracing();
initSentry();

// Observability must initialize before Express and Mongoose are imported.
// eslint-disable-next-line import/order
const mongoose = require('mongoose');
const app = require('./app');
const { createHttpServer } = require('./utils/httpServer');
const config = require('./config/config');
const logger = require('./config/logger');
const models = require('./models');
const retry = require('./utils/retry');
const roleService = require('./services/role.service');
const workerScheduler = require('./services/workerScheduler.service');

let server;
let shuttingDown = false;

mongoose.connection.on('error', (error) => {
  logger.error('MongoDB connection error', { stack: error.stack });
});
mongoose.connection.on('disconnected', () => {
  logger.warn('MongoDB disconnected');
});

const connectWithRetry = () =>
  retry(
    () =>
      mongoose.connect(config.mongoose.url, {
        serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
      }),
    {
      retries: config.mongoose.connectRetries,
      delayMs: config.mongoose.connectRetryDelayMs,
      onRetry: (error, attempt) => {
        logger.warn(`MongoDB connection attempt ${attempt} failed: ${error.message}`);
      },
    }
  );

const shutdown = async (reason, exitCode = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`Shutting down (${reason})`);

  const forceExit = setTimeout(() => {
    logger.error(`Graceful shutdown timed out after ${config.shutdownTimeoutMs}ms`);
    process.exit(1);
  }, config.shutdownTimeoutMs);
  forceExit.unref();

  try {
    if (server && server.listening) {
      const closePromise = new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
      await closePromise;
    }
    await workerScheduler.stopWorkerScheduler();
    await mongoose.disconnect();
    await shutdownTracing();
    await shutdownSentry();
    clearTimeout(forceExit);
    logger.info('Shutdown complete');
    process.exit(exitCode);
  } catch (error) {
    clearTimeout(forceExit);
    logger.error('Shutdown failed', { stack: error.stack });
    process.exit(1);
  }
};

const start = async () => {
  await connectWithRetry();
  logger.info('Connected to MongoDB');
  // Build/verify indexes before accepting traffic (unique, TTL, and 2dsphere).
  await Promise.all(Object.values(models).map((model) => model.init()));
  logger.info('Database indexes ready');
  await roleService.ensureBuiltInRoles();
  logger.info('Built-in roles ready');

  server = createHttpServer(app);

  server.on('error', (error) => {
    logger.error('HTTP server error', { stack: error.stack });
    shutdown('HTTP server error', 1);
  });

  server.listen(config.port, () => {
    logger.info(`Listening on port ${config.port}`);
    workerScheduler.startWorkerScheduler();
    if (process.send) {
      try {
        process.send('ready');
      } catch (error) {
        logger.warn('Unable to notify PM2 that the app is ready');
      }
    }
  });
};

const fatal = (error) => {
  logger.error(error);
  shutdown('fatal process error', 1);
};

process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);
process.on('SIGTERM', () => shutdown('SIGTERM', 0));
process.on('SIGINT', () => shutdown('SIGINT', 0));

if (require.main === module) {
  start().catch((error) => {
    logger.error('Failed to start application', { stack: error.stack });
    process.exit(1);
  });
}

module.exports = { app, start, shutdown };
