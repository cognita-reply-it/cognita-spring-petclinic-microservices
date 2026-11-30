import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import { Service, services, serviceUrl } from './config';

type Span = { traceId: string; id: string; parentId?: string };
const context = new AsyncLocalStorage<Span>();
const id = (bytes: number) => randomBytes(bytes).toString('hex');

async function residentMemoryBytes(): Promise<number | undefined> {
  try {
    const rss = process.memoryUsage.rss();
    if (Number.isSafeInteger(rss) && rss > 0) return rss;
  } catch {
    // libuv can lack access to the process filesystem in restricted containers.
  }
  const path = process.env.PRINCIPAL_TEST_PROCESS_METRICS;
  if (!path) return;

  const deadline = performance.now() + 2000;
  do {
    try {
      const sample = JSON.parse(await readFile(path, 'utf8'));
      const rss = sample.rssBytesByPid?.[String(process.pid)];
      const age = Date.now() - sample.sampledAt;
      if (Number.isSafeInteger(sample.sampledAt) && age >= 0 && age <= 2000 &&
          Number.isSafeInteger(rss) && rss > 0) return rss;
    } catch {
      // The sampler may still be publishing its first snapshot for this process.
    }
    await delay(50);
  } while (performance.now() < deadline);
}

function incoming(header: unknown): Span {
  const fields = typeof header === 'string' && /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/.exec(header);
  return fields && !/^0+$/.test(fields[1]) && !/^0+$/.test(fields[2])
    ? { traceId: fields[1], parentId: fields[2], id: id(8) } : { traceId: id(16), id: id(8) };
}

export function propagateFetch() {
  const original = globalThis.fetch;
  const origins = new Set((Object.keys(services) as Service[]).map(serviceUrl));
  globalThis.fetch = (input, init) => {
    const span = context.getStore();
    const url = input instanceof Request ? input.url : String(input);
    if (!span || !origins.has(new URL(url).origin)) return original(input, init);
    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
    headers.set('traceparent', '00-' + span.traceId + '-' + span.id + '-01');
    return original(input, { ...init, headers });
  };
  return () => { globalThis.fetch = original; };
}

export function instrument(app: FastifyInstance, service: string, endpoint?: string) {
  const counts = new Map<string, {count: number; seconds: number; max: number}>();
  const starts = new WeakMap<object, {span: Span; time: number; timestamp: number}>();
  let pendingExports = 0;
  app.addHook('onRequest', (request, reply, done) => {
    const span = incoming(request.headers.traceparent);
    starts.set(request, {span, time: performance.now(), timestamp: Date.now() * 1000});
    context.run(span, done);
  });
  app.addHook('onResponse', async (request, reply) => {
    const start = starts.get(request);
    if (!start) return;
    const elapsed = (performance.now() - start.time) / 1000;
    const route = request.routeOptions.url || 'unmatched';
    const method = request.method;
    const key = '{service="' + service + '",method="' + method + '",route="' + route +
      '",status="' + reply.statusCode + '"}';
    const metric = counts.get(key) || {count: 0, seconds: 0, max: 0};
    metric.count += 1;
    metric.seconds += elapsed;
    metric.max = Math.max(metric.max, elapsed);
    counts.set(key, metric);
    if (endpoint && pendingExports < 16) {
      pendingExports++;
      const span = {...start.span, name: method + ' ' + route, kind: 'SERVER',
        timestamp: start.timestamp, duration: Math.round(elapsed * 1e6),
        localEndpoint: {serviceName: service}, tags: {'http.status_code': String(reply.statusCode)}};
      void fetch(endpoint, {method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify([span]), signal:AbortSignal.timeout(1000), redirect:'error'})
        .catch(() => undefined).finally(() => { pendingExports--; });
    }
  });
  return async () => {
    const lines = ['# TYPE petclinic_http_requests_total counter',
      ...Array.from(counts, ([labels, v]) => 'petclinic_http_requests_total' + labels + ' ' + v.count),
      '# TYPE petclinic_http_request_duration_seconds summary',
      ...Array.from(counts, ([labels, v]) => 'petclinic_http_request_duration_seconds_sum' + labels + ' ' + v.seconds +
        '\npetclinic_http_request_duration_seconds_count' + labels + ' ' + v.count),
      '# TYPE petclinic_http_request_duration_seconds_max gauge',
      ...Array.from(counts, ([labels, v]) => 'petclinic_http_request_duration_seconds_max' + labels + ' ' + v.max)];
    const rss = await residentMemoryBytes();
    if (rss !== undefined) {
      lines.push('# TYPE process_resident_memory_bytes gauge', 'process_resident_memory_bytes ' + rss);
    }
    return lines.join('\n') + '\n';
  };
}
