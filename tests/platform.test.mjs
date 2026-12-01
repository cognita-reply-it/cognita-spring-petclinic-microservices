import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { JSDOM } from 'jsdom';
import { createAdmin } from '../server/admin.mjs';
import { createGateway } from '../server/gateway.mjs';
import { createGenai } from '../server/genai/app.mjs';
import { openDatabase } from '../server/data/database.mjs';
import { listenAddress, services, serviceUrl, validateServiceConfig } from '../server/platform.mjs';
import { createHttpTransport } from './http-transport.mjs';

function setEnv(t, key, value) {
  const prior = process.env[key];
  process.env[key] = value;
  t.after(() => prior === undefined ? delete process.env[key] : process.env[key] = prior);
}

test('discovery resolves EC2 DNS names, full HTTP origins, and IPv6 endpoints; listen config is independent', () => {
  assert.deepEqual(services.map(service => serviceUrl(service, {})), [
    'http://api-gateway:8080', 'http://customers-service:8081', 'http://visits-service:8082',
    'http://vets-service:8083', 'http://genai-service:8084', 'http://admin-server:9090',
  ]);
  assert.equal(serviceUrl('vets', { VETS_HOST: 'vets.internal.example', VETS_PORT: '9040' }), 'http://vets.internal.example:9040');
  assert.equal(serviceUrl('vets', { VETS_HOST: '::1' }), 'http://[::1]:8083');
  assert.equal(serviceUrl('vets', { VETS_URL: 'https://ec2.example:443/', VETS_HOST: 'unused' }), 'https://ec2.example');
  assert.deepEqual(listenAddress('admin', { PORT: '9088', HOST: '[::]' }), [9088, '::']);
  assert.deepEqual(listenAddress('customers', {}), [8081, '0.0.0.0']);
});

test('invalid active config fails initialization without resolving or connecting to a downstream', async t => {
  for (const [field, values] of Object.entries({
    VETS_URL: ['mailto:abc', 'http://user:pass@vets', 'https://vets:90000', 'http://vets:0', 'http://vets/path', 'http://vets/#x', '', 'http://vets?', 'http://custom host'],
    VETS_PORT: ['0', 'not-a-port', '65536'], VETS_HOST: ['no/slash', '', 'user@host'],
    HOST: ['http://localhost', ''], PORT: ['0', '65536'], ADMIN_TIMEOUT_MS: ['-1', 'nan', '999999999999'],
  })) {
    for (const value of values) await assert.rejects(createAdmin({ env: { [field]: value } }), new RegExp(field));
  }
  assert.throws(() => openDatabase('customers', {}), /CUSTOMERS_DATABASE_URL/);
  assert.throws(() => openDatabase('visits', { VISITS_DATABASE_URL: 'mysql://host/' }), /database name/);
  assert.throws(() => validateServiceConfig('gateway', { GATEWAY_TIMEOUT_MS: '0' }), /GATEWAY_TIMEOUT_MS/);
  setEnv(t, 'CUSTOMERS_URL', 'ldap://localhost');
  await assert.rejects(createGateway(), /CUSTOMERS_URL/);
  await assert.rejects(createGenai(), /CUSTOMERS_URL/);
});

test('admin monitors configured origins and bounds unreachable, silent and unhealthy instances', async t => {
  const transport = createHttpTransport(t);
  const env = { ADMIN_TIMEOUT_MS: '100', VETS_HOST: 'vets.ec2.internal', VETS_PORT: '9943' };
  const expectedPaths = [];
  function target(name, result, status = 200) {
    return transport.origin(name, createServer((req, res) => {
      expectedPaths.push(req.url);
      if (result === undefined) return;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(result));
    }));
  }
  env.GATEWAY_URL = target('gw.ec2.internal', { status: 'UP' });
  env.CUSTOMERS_URL = target('customers.ec2.internal', { status: 'DOWN' }, 503);
  env.VISITS_URL = target('visits.ec2.internal', { unexpected: 'body' });
  target('vets.ec2.internal', undefined);
  env.GENAI_URL = 'http://missing.internal';
  env.ADMIN_URL = 'http://admin.internal';
  const app = await createAdmin({ env, fetchImpl: transport.fetch });
  t.after(() => app.close());
  const admin = transport.origin('admin.internal', app.getHttpServer());
  const started = performance.now();
  const response = await transport.fetch(admin + '/instances');
  assert.equal(response.status, 200);
  const instances = await response.json();
  assert.ok(performance.now() - started < 2500);
  assert.deepEqual(instances.map(instance => [instance.id, instance.statusInfo.status]), [
    ['gateway', 'UP'], ['customers', 'DOWN'], ['visits', 'UNKNOWN'], ['vets', 'OFFLINE'], ['genai', 'OFFLINE'], ['admin', 'UP'],
  ]);
  assert.ok(expectedPaths.every(path => path === '/actuator/health'));
  const detail = await (await transport.fetch(admin + '/instances/vets')).json();
  assert.equal(detail.registration.healthUrl, 'http://vets.ec2.internal:9943/actuator/health');
  assert.equal((await transport.fetch(admin + '/instances/unknown')).status, 404);
  const page = await transport.fetch(admin);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const html = await page.text();
  for (const instance of instances) assert.ok(html.includes(instance.registration.serviceUrl));
  assert.match(html, /OFFLINE/);
  assert.match(html, /View JSON/);
  const { document } = new JSDOM(html).window;
  assert.deepEqual([...document.querySelectorAll('tbody tr')].map(row =>
    [...row.cells].slice(0, 3).map(cell => cell.textContent)),
    instances.map(({ registration, statusInfo }) => [registration.name, statusInfo.status, registration.serviceUrl]));
  assert.deepEqual([...document.links].map(link => link.getAttribute('href')), ['/', '/instances']);
  assert.equal(document.querySelector('meta[http-equiv="refresh"]').content, '30');
});

test('gateway and GenAI apply their existing fallbacks when a configured DNS target disappears', async t => {
  const transport = createHttpTransport(t);
  const absent = 'http://missing-clinic.ec2.internal:8081';
  setEnv(t, 'CUSTOMERS_URL', absent);
  t.mock.method(globalThis, 'fetch', transport.fetch);
  const gateway = await createGateway();
  t.after(() => gateway.close());
  const gatewayOrigin = transport.origin('api-gateway', gateway.getHttpServer());
  assert.equal((await transport.fetch(gatewayOrigin + '/api/gateway/owners/1')).status, 502);

  const model = transport.origin('model', createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', tool_calls: [
      { id: 'list', type: 'function', function: { name: 'listOwners', arguments: '{}' } },
    ] } }] }));
  }));
  const attempts = [];
  const genai = await createGenai({
    env: { OPENAI_BASE_URL: model, OPENAI_API_KEY: 'test' },
    fetchImpl: (url, options) => { attempts.push(String(url)); return transport.fetch(url, options); },
  });
  t.after(() => genai.close());
  const chat = transport.origin('genai-service', genai.getHttpServer());
  const reply = await transport.fetch(chat + '/chatclient', { method: 'POST', body: 'List owners' });
  assert.equal(reply.status, 200);
  assert.equal(await reply.text(), 'Chat is currently unavailable. Please try again later.');
  assert.deepEqual(attempts, [model + '/chat/completions', absent + '/owners']);
});
