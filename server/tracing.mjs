// Preload before the service entry point so HTTP clients capture trace context.
if (process.env.OTEL_TRACES_EXPORTER && process.env.OTEL_TRACES_EXPORTER !== 'none') {
  const { NodeSDK } = await import('@opentelemetry/sdk-node');
  const { HttpInstrumentation } = await import('@opentelemetry/instrumentation-http');
  const { UndiciInstrumentation } = await import('@opentelemetry/instrumentation-undici');
  const { createRequire, syncBuiltinESMExports } = await import('node:module');
  const sdk = new NodeSDK({
    instrumentations: [new HttpInstrumentation(), new UndiciInstrumentation()],
    metricReaders: [],
    logRecordProcessors: [],
  });
  sdk.start();
  // Apply the SDK’s CommonJS hooks before synchronizing named ESM imports.
  const require = createRequire(import.meta.url);
  require('node:http');
  require('node:https');
  syncBuiltinESMExports();
  process.once('beforeExit', () => sdk.shutdown().catch(() => {
    console.error('Unable to flush tracing exporter');
  }));
}
