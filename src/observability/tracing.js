const { NodeTracerProvider } = require('@opentelemetry/sdk-trace-node');
const { BatchSpanProcessor, ParentBasedSampler, TraceIdRatioBasedSampler } = require('@opentelemetry/sdk-trace-base');
const { registerInstrumentations } = require('@opentelemetry/instrumentation');
const { HttpInstrumentation } = require('@opentelemetry/instrumentation-http');
const { MongoDBInstrumentation } = require('@opentelemetry/instrumentation-mongodb');
const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
const { resourceFromAttributes } = require('@opentelemetry/resources');
const { ATTR_SERVICE_NAME } = require('@opentelemetry/semantic-conventions');
const Sentry = require('@sentry/node');
const config = require('../config/config');
const logger = require('../config/logger');

let provider;

const ignoredIncomingPath = (request) => {
  const path = (request.url || '').split('?')[0];
  return ['/health', '/ready', '/metrics'].includes(path);
};

const ignoredOutgoingHosts = () => {
  const hosts = new Set();

  [config.otel.endpoint, config.sentry.dsn].forEach((endpoint) => {
    if (!endpoint) return;
    try {
      hosts.add(new URL(endpoint).hostname);
    } catch (error) {
      logger.warn('Unable to parse observability endpoint host', { error: error.message });
    }
  });

  return hosts;
};

const startTracing = () => {
  if (provider) return false;

  try {
    const spanProcessors = [];

    if (config.otel.enabled) {
      const exporter = new OTLPTraceExporter(config.otel.endpoint ? { url: config.otel.endpoint } : {});
      spanProcessors.push(new BatchSpanProcessor(exporter));
    }

    // Sentry owns the subscription to this OpenTelemetry pipeline; add an OTLP
    // span processor so the same spans also reach the Sentry project.
    const sentryEndpoint = config.sentry.dsn ? Sentry.getOtlpTracesEndpoint(config.sentry.dsn) : undefined;
    if (sentryEndpoint) {
      spanProcessors.push(new BatchSpanProcessor(new OTLPTraceExporter(sentryEndpoint)));
    }

    if (spanProcessors.length === 0) return false;

    provider = new NodeTracerProvider({
      resource: resourceFromAttributes({
        [ATTR_SERVICE_NAME]: config.otel.serviceName,
        'service.version': config.sentry.release,
      }),
      sampler: new ParentBasedSampler({
        root: new TraceIdRatioBasedSampler(config.otel.sampleRate),
      }),
      spanProcessors,
    });

    provider.register();
    const ignoredHosts = ignoredOutgoingHosts();
    registerInstrumentations({
      instrumentations: [
        new HttpInstrumentation({
          ignoreIncomingRequestHook: ignoredIncomingPath,
          // Do not trace the exporters' own requests; that would feed spans to
          // the exporter again and create a self-sustaining span loop.
          ignoreOutgoingRequestHook: (request) => ignoredHosts.has(request.hostname),
        }),
        new MongoDBInstrumentation(),
      ],
    });

    logger.info('OpenTelemetry tracing enabled', {
      endpoint: config.otel.endpoint || 'otlp-default',
      sentry: Boolean(sentryEndpoint),
      sampleRate: config.otel.sampleRate,
    });
    return true;
  } catch (error) {
    provider = undefined;
    logger.warn('Unable to start OpenTelemetry tracing', { error: error.message });
    return false;
  }
};

const shutdownTracing = async () => {
  if (!provider) return;
  const activeProvider = provider;
  provider = undefined;
  await activeProvider.shutdown();
};

module.exports = { startTracing, shutdownTracing, ignoredIncomingPath };
