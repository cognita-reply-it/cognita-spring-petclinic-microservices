import assert from 'node:assert/strict';
import test from 'node:test';
import { createHttpTransport } from './http-transport.mjs';

// A fresh test process installs the same instrumentation preload used by the image.
test('instrumented HTTP client carries the active trace ID to downstream HTTP', async t => {
  process.env.OTEL_TRACES_EXPORTER = 'console';
  process.env.OTEL_SERVICE_NAME = 'trace-fixture';
  await import('../dist/server/tracing.mjs');
  const { context, trace } = await import('@opentelemetry/api');
  const { createServer } = await import('node:http');
  const net = createHttpTransport(t);
  const server = createServer((req, res) => res.end(req.headers.traceparent || 'missing'));
  const origin = net.origin('tracing.test', server);
  const tracer = trace.getTracer('petclinic-integration');
  const span = tracer.startSpan('fixture');
  try {
    const response = await context.with(trace.setSpan(context.active(), span), () => net.fetch(origin));
    const header = await response.text();
    assert.match(header, /^00-[a-f0-9]{32}-[a-f0-9]{16}-01$/);
    assert.equal(header.split('-')[1], span.spanContext().traceId);
  } finally { span.end(); }
});
