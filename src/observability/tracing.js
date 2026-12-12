const { NodeTracerProvider } = require('@opentelemetry/sdk-trace-node');
const { BatchSpanProcessor, ParentBasedSampler, TraceIdRatioBasedSampler } = require('@opentelemetry/sdk-trace-base');
const { registerInstrumentations } = require('@opentelemetry/instrumentation');
const { HttpInstrumentation } = require('@opentelemetry/instrumentation-http');
const { MongoDBInstrumentation } = require('@opentelemetry/instrumentation-mongodb');
const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
const { resourceFromAttributes } = require('@opentelemetry/resources');
const { ATTR_SERVICE_NAME } = require('@opentelemetry/semantic-conventions');
const config = require('../config/config');
const logger = require('../config/logger');

let provider;

const ignoredIncomingPath = (request) => {
  const path = (request.url || '').split('?')[0];
  return ['/health', '/ready', '/metrics'].includes(path);
};

const startTracing = () => {
  if (!config.otel.enabled || provider) return false;

  try {
    const exporter = new OTLPTraceExporter(config.otel.endpoint ? { url: config.otel.endpoint } : {});

    provider = new NodeTracerProvider({
      resource: resourceFromAttributes({
        [ATTR_SERVICE_NAME]: config.otel.serviceName,
        'service.version': config.sentry.release,
      }),
      sampler: new ParentBasedSampler({
        root: new TraceIdRatioBasedSampler(config.otel.sampleRate),
      }),
      spanProcessors: [new BatchSpanProcessor(exporter)],
    });

    provider.register();
    registerInstrumentations({
      instrumentations: [
        new HttpInstrumentation({ ignoreIncomingRequestHook: ignoredIncomingPath }),
        new MongoDBInstrumentation(),
      ],
    });

    logger.info('OpenTelemetry tracing enabled', {
      endpoint: config.otel.endpoint || 'otlp-default',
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
