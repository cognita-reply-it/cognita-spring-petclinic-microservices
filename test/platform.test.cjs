const test = require('node:test');
const assert = require('node:assert/strict');
const {Module} = require('@nestjs/common');
const {Pool} = require('pg');
const {config, serviceUrl, healthUrl, services} = require('../dist/services/platform/config');
const {createRuntime} = require('../dist/services/platform/runtime');
const {AdminModule} = require('../dist/services/admin/module');
const {GatewayModule} = require('../dist/services/gateway/module');

function environment(t, overrides = {}) {
  const values = {NODE_ENV: '', PORT: '', MANAGEMENT_PORT: '', DATABASE_URL: '', PGHOST: '',
    PGPASSWORD: '', ADMIN_TOKEN: '', ZIPKIN_ENDPOINT: ''};
  for (const name of Object.keys(services)) {
    values[name.toUpperCase() + '_URL'] = '';
    values[name.toUpperCase() + '_MANAGEMENT_PORT'] = '';
  }
  Object.assign(values, overrides);
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => previous === undefined ? delete process.env[key] : process.env[key] = previous);
  }
}

test('service settings use stable DNS names and distinct typed application and management ports', t => {
  environment(t);
  assert.equal(config('gateway').name, 'gateway');
  assert.equal(config('gateway').profile, 'development');
  assert.equal(config('gateway').port, 8080);
  assert.equal(config('gateway').managementPort, 9100);
  assert.equal(serviceUrl('customers'), 'http://customers-service:8081');
  assert.equal(healthUrl('visits'), 'http://visits-service:9100/actuator/health');
  assert.equal(healthUrl('web'), 'http://web:3000/health');

  Object.assign(process.env, {NODE_ENV: 'production', PORT: '8899', MANAGEMENT_PORT: '9310',
    VISITS_MANAGEMENT_PORT: '9350', VISITS_URL: 'https://visits.test:8443/', WEB_URL: 'http://ui.test:4000'});
  assert.equal(config('gateway').profile, 'production');
  assert.equal(config('gateway').port, 8899);
  assert.equal(config('gateway').managementPort, 9310);
  assert.equal(healthUrl('visits'), 'https://visits.test:9350/actuator/health');
  assert.equal(healthUrl('web'), 'http://ui.test:4000/health');
});

test('invalid origins, ports, profiles, missing database and admin credentials fail validation', t => {
  environment(t);
  const invalid = [
    ['NODE_ENV', 'typo'], ['PORT', 'zero'], ['PORT', '-1'], ['PORT', '65536'],
    ['MANAGEMENT_PORT', '8080'], ['MANAGEMENT_PORT', '99999'],
    ['CUSTOMERS_URL', 'file:///fixture'], ['VISITS_URL', 'http://user:password@visits.test'],
    ['WEB_URL', 'https://web.test/path'], ['ADMIN_URL', 'http://admin.test/?query=1'],
  ];
  for (const [key, value] of invalid) {
    process.env[key] = value;
    assert.throws(() => config('gateway'), undefined, key);
    process.env[key] = '';
  }
  assert.throws(() => config('customers'), /PostgreSQL/);
  process.env.DATABASE_URL = 'mysql://db.test/clinic';
  assert.throws(() => config('visits'), /PostgreSQL/);
  assert.throws(() => config('admin'), /ADMIN_TOKEN/);
});

test('per-service PostgreSQL DSNs round-trip all credential characters', t => {
  const password = 'a%2F % :@/?#[]';
  environment(t, {PGHOST: 'db.test', PGPASSWORD: password});
  for (const service of ['customers', 'vets', 'visits']) {
    const parsed = new URL(config(service).databaseUrl);
    assert.equal(parsed.protocol, 'postgresql:');
    assert.equal(parsed.hostname, 'db.test');
    assert.equal(parsed.pathname, '/petclinic');
    assert.equal(parsed.username, service);
    assert.equal(decodeURIComponent(parsed.password), password);
  }
  process.env.DATABASE_URL = 'postgres://external@primary.test/managed';
  assert.equal(config('visits').databaseUrl, process.env.DATABASE_URL);
});

test('a failing service constructor releases its database pool and preserves the startup error', async t => {
  environment(t, {DATABASE_URL: 'postgres://fixture@localhost/clinic'});
  const startupError = new Error('fixture initialization failed');
  const end = t.mock.method(Pool.prototype, 'end');
  let pool;
  class BrokenModule {}
  Module({providers: [{provide: 'fixture', inject: ['DB'], useFactory(database) {
    pool = database;
    throw startupError;
  }}]})(BrokenModule);
  await assert.rejects(createRuntime('customers', BrokenModule), error => error === startupError);
  assert.ok(pool instanceof Pool);
  assert.equal(end.mock.callCount(), 1);
  assert.equal(end.mock.calls[0].this, pool);
});

test('gateway fronts authenticated admin registration, dashboard, outages and recovery with private telemetry', async t => {
  environment(t, {ADMIN_TOKEN: 'test-token', ZIPKIN_ENDPOINT: 'http://tracing.test/api/v2/spans'});
  const offline = new Set(['visits']);
  const checks = [];
  const spans = [];
  let admin;
  let gateway;
  t.mock.method(globalThis, 'fetch', async (target, options = {}) => {
    const url = new URL(target);
    if (url.href === process.env.ZIPKIN_ENDPOINT) {
      spans.push(...JSON.parse(options.body));
      return new Response(null, {status: 202});
    }
    if (url.origin === serviceUrl('admin') && url.pathname.startsWith('/admin')) {
      const result = await admin.app.inject({method: 'GET', url: url.pathname,
        headers: Object.fromEntries(new Headers(options.headers))});
      return new Response(result.rawPayload, {status: result.statusCode, headers: result.headers});
    }
    const service = Object.keys(services).find(name => healthUrl(name) === url.href);
    assert.ok(service, 'Unknown registered service URL ' + url);
    checks.push({service, authorization: new Headers(options.headers).get('authorization')});
    if (offline.has(service)) throw new Error('Service offline');
    if (service === 'admin' || service === 'gateway') {
      const runtime = service === 'admin' ? admin : gateway;
      const result = await runtime.management.inject(url.pathname);
      return new Response(result.rawPayload, {status: result.statusCode, headers: result.headers});
    }
    return Response.json({status: 'UP'});
  });
  t.after(async () => {
    const failures = [];
    for (const runtime of [gateway, admin]) {
      try { await runtime?.close(); } catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures, 'Platform fixture cleanup failed');
  });
  admin = await createRuntime('admin', AdminModule);
  gateway = await createRuntime('gateway', GatewayModule);
  const auth = {authorization: 'Bearer test-token'};
  const list = headers => gateway.app.inject({url: '/admin/services', headers});
  const unauthorized = await list({});
  assert.equal(unauthorized.statusCode, 401);
  assert.match(unauthorized.headers['www-authenticate'], /^Basic realm=/);
  assert.equal((await list({authorization: 'Bearer wrong'})).statusCode, 401);
  assert.equal(checks.length, 0);

  const traceId = '1234567890abcdef1234567890abcdef';
  const result = await list({...auth, traceparent: '00-' + traceId + '-1234567890abcdef-01'});
  assert.equal(result.statusCode, 200);
  const expected = Object.keys(services).sort();
  assert.deepEqual(result.json().map(s => s.name).sort(), expected);
  assert.deepEqual(result.json().filter(s => s.status !== 'UP'), [{name: 'visits', status: 'DOWN'}]);
  assert.deepEqual(checks.map(s => s.service).sort(), expected);
  assert.ok(checks.every(check => check.authorization === null));

  offline.clear();
  const basic = 'Basic ' + Buffer.from('admin:test-token').toString('base64');
  const dashboard = await gateway.app.inject({url: '/admin', headers: {authorization: basic}});
  assert.equal(dashboard.statusCode, 200);
  assert.match(dashboard.headers['content-type'], /^text\/html/);
  assert.match(dashboard.payload, /<td>visits<\/td><td>UP<\/td>/);
  assert.ok((await list(auth)).json().every(s => s.status === 'UP'));

  for (const runtime of [admin, gateway]) {
    assert.equal((await runtime.app.inject('/actuator/prometheus')).statusCode, 404);
    assert.equal((await runtime.app.inject('/actuator/health')).statusCode, 404);
    const health = await runtime.management.inject('/actuator/health');
    assert.equal(health.statusCode, 200);
    assert.deepEqual(health.json(), {status: 'UP'});
    const metrics = await runtime.management.inject('/actuator/prometheus');
    assert.equal(metrics.statusCode, 200);
    assert.match(metrics.body, /petclinic_http_requests_total\{[^\n]*status="401"\} [1-9]/);
    assert.match(metrics.body, /petclinic_http_request_duration_seconds_count/);
    assert.doesNotMatch(metrics.body, /test-token/);
  }
  const parent = spans.find(s => s.traceId === traceId && s.localEndpoint.serviceName === 'gateway');
  const child = spans.find(s => s.traceId === traceId && s.localEndpoint.serviceName === 'admin');
  assert.ok(parent && child);
  assert.equal(child.parentId, parent.id);
});
