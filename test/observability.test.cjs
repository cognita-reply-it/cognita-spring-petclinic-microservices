const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { Module, Controller, Post, Body, Res } = require('@nestjs/common');
const { createRuntime } = require('../dist/services/platform/runtime');
const { services, serviceUrl } = require('../dist/services/platform/config');

const read = relative => readFileSync(resolve(__dirname, '..', relative), 'utf8');
const traceId = '1234567890abcdef1234567890abcdef';
const parentId = '1234567890abcdef';

function configure(t, key, value) {
  const previous = process.env[key];
  process.env[key] = value;
  t.after(() => previous === undefined ? delete process.env[key] : process.env[key] = previous);
}

test('internal management reports readiness and instruments requests without exporting clinical data', async t => {
  const collector = 'http://collector.test:9411/api/v2/spans';
  configure(t, 'ZIPKIN_ENDPOINT', collector);
  configure(t, 'CUSTOMERS_URL', 'http://customers.test:8081');
  const exports = [];
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === collector) {
      exports.push(...JSON.parse(init.body));
      return new Response(null, { status: 202 });
    }
    requests.push({ url, headers: new Headers(init?.headers || input.headers) });
    return new Response(null, { status: 204 });
  });
  class FixtureController {
    async send(body, reply) {
      await fetch(new Request(serviceUrl('customers') + '/owners', { headers: { accept: 'application/json' } }));
      await fetch('https://fixture-provider.test/v1/model');
      return reply.code(body.fail ? 503 : 201).send({});
    }
  }
  Controller()(FixtureController);
  const prototype = FixtureController.prototype;
  Post('fixture/:id')(prototype, 'send', Object.getOwnPropertyDescriptor(prototype, 'send'));
  Body()(prototype, 'send', 0);
  Res()(prototype, 'send', 1);
  class FixtureModule {}
  Module({controllers: [FixtureController]})(FixtureModule);
  const runtime = await createRuntime('gateway', FixtureModule);
  t.after(() => runtime.close());
  const http = runtime.app.getHttpAdapter().getInstance();

  const details = { url: '/fixture/private-record?query=private-query', method: 'POST',
    headers: { traceparent: '00-' + traceId + '-' + parentId + '-01', authorization: 'Bearer private-key' },
    payload: { name: 'private-name' } };
  assert.equal((await http.inject(details)).statusCode, 201);
  assert.equal((await http.inject({ ...details, headers: { traceparent: 'malformed' },
    payload: { name: 'private-name', fail: true } })).statusCode, 503);
  assert.equal((await http.inject({ method: 'GET', url: '/actuator/prometheus' })).statusCode, 404);
  const health = await runtime.management.inject('/actuator/health');
  assert.equal(health.statusCode, 200);
  assert.deepEqual(health.json(), { status: 'UP' });

  const scrape = await runtime.management.inject('/actuator/prometheus');
  assert.equal(scrape.statusCode, 200);
  assert.match(scrape.headers['content-type'], /text\/plain/);
  for (const status of [201, 503]) {
    const labels = '{service="gateway",method="POST",route="/fixture/:id",status="' + status + '"}';
    assert.ok(scrape.payload.includes('petclinic_http_requests_total' + labels + ' 1\n'));
    assert.ok(scrape.payload.includes('petclinic_http_request_duration_seconds_count' + labels + ' 1\n'));
    assert.ok(scrape.payload.includes('petclinic_http_request_duration_seconds_sum' + labels + ' '));
    assert.ok(scrape.payload.includes('petclinic_http_request_duration_seconds_max' + labels + ' '));
  }
  assert.match(scrape.payload, /process_resident_memory_bytes [1-9]\d*/);
  const spans = exports.filter(span => span.name === 'POST /fixture/:id');
  assert.equal(spans.length, 2);
  const [created, failed] = spans;
  assert.equal(created.traceId, traceId);
  assert.equal(created.parentId, parentId);
  assert.match(created.id, /^[a-f0-9]{16}$/);
  assert.equal(created.localEndpoint.serviceName, 'gateway');
  assert.equal(created.kind, 'SERVER');
  assert.equal(created.tags['http.status_code'], '201');
  assert.ok(created.timestamp > 0 && created.duration >= 0);
  assert.match(failed.traceId, /^[a-f0-9]{32}$/);
  assert.notEqual(failed.traceId, traceId);
  assert.equal(failed.parentId, undefined);
  assert.equal(failed.tags['http.status_code'], '503');
  assert.equal(requests.length, 4);
  for (let i = 0; i < spans.length; i++) {
    const { traceId, id } = spans[i];
    assert.equal(requests[i * 2].headers.get('accept'), 'application/json');
    assert.equal(requests[i * 2].headers.get('traceparent'), '00-' + traceId + '-' + id + '-01');
    assert.equal(requests[i * 2 + 1].headers.get('traceparent'), null);
  }
  for (const secret of ['private-name', 'private-query', 'private-key', 'private-record']) {
    assert.ok(!JSON.stringify(exports).includes(secret));
    assert.ok(!scrape.payload.includes(secret));
  }
});

const businessPanels = [
  ['Owners Updated', '/owners/:ownerId', 'PUT'],
  ['Owners Created', '/owners', 'POST'],
  ['Pets Created', '/owners/:ownerId/pets', 'POST'],
  ['Visit Created', '/owners/:owner/pets/:petId/visits', 'POST'],
];

test('Prometheus scrapes every backend management port and Grafana provisions metrics and traces', () => {
  const scrape = read('docker/prometheus/prometheus.yml');
  assert.match(scrape, /metrics_path: \/actuator\/prometheus/);
  const targets = [...scrape.matchAll(/^\s+- ([\w-]+):9100$/gm)].map(match => match[1]).sort();
  const backends = Object.entries(services).filter(([name]) => name !== 'web');
  assert.deepEqual(targets, backends.map(([, [host]]) => host).sort());
  assert.doesNotMatch(scrape, /web:3000/);
  const sources = read('docker/grafana/provisioning/datasources/all.yml');
  assert.match(sources, /uid: petclinic-prometheus\s+type: prometheus/);
  assert.match(sources, /uid: petclinic-zipkin\s+type: zipkin/);
  assert.match(read('docker/grafana/grafana.ini'), /\[auth\.anonymous\]\s+enabled = false/);
  const dashboard = JSON.parse(read('docker/grafana/dashboards/grafana-petclinic-dashboard.json'));
  assert.equal(dashboard.uid, '69JXeR0iw');
  assert.equal(dashboard.title, 'Spring Petclinic Metrics');
  for (const panel of dashboard.panels) {
    assert.equal(panel.datasource.uid, 'petclinic-prometheus');
    assert.ok(panel.targets.length > 0);
    assert.ok(panel.targets.every(target => target.expr.includes('petclinic_http_')));
  }
  const targetsByTitle = new Map(dashboard.panels.map(panel => [panel.title, panel.targets]));
  for (const [title, route, method] of businessPanels) {
    const expr = targetsByTitle.get(title)[0].expr;
    assert.ok(expr.includes('route="' + route + '"') && expr.includes('method="' + method + '"'));
    assert.ok(expr.includes('status=~"2.."'));
  }
});
