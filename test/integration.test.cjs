const test = require('node:test');
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {PGlite} = require('@electric-sql/pglite');
const {Pool} = require('pg');
const {createRuntime} = require('../dist/services/platform/runtime');
const {serviceUrl} = require('../dist/services/platform/config');
const {CustomersModule} = require('../dist/services/customers/module');
const {VisitsModule} = require('../dist/services/visits/module');
const {VetsModule} = require('../dist/services/vets/module');
const {GenaiModule} = require('../dist/services/genai/module');
const {GatewayModule} = require('../dist/services/gateway/module');

test('gateway, clinical services, PostgreSQL and chat tools share the persisted clinical journey', async t => {
  const db = new PGlite();
  const runtimes = [];
  const routes = new Map();
  const offline = new Set();
  const variables = {DATABASE_URL: 'postgres://fixture@localhost/clinic', AI_PROVIDER: 'openai',
    OPENAI_BASE_URL: 'http://model.test/v1', OPENAI_API_KEY: 'fixture', ZIPKIN_ENDPOINT: '',
    NODE_ENV: 'test', PORT: '', MANAGEMENT_PORT: ''};
  for (const name of ['gateway', 'customers', 'visits', 'vets', 'genai', 'admin', 'web']) {
    variables[name.toUpperCase() + '_URL'] = 'http://' + name + '.test';
  }
  for (const [key, value] of Object.entries(variables)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => previous === undefined ? delete process.env[key] : process.env[key] = previous);
  }
  t.after(async () => {
    const failures = [];
    for (const runtime of runtimes.reverse()) {
      try { await runtime.close(); } catch (error) { failures.push(error); }
    }
    try { await db.close(); } catch (error) { failures.push(error); }
    if (failures.length) throw new AggregateError(failures, 'Integration fixture cleanup failed');
  });
  for (const schema of ['customers', 'visits', 'vets']) {
    await db.exec(await readFile(path.join(__dirname, '../db', schema + '.sql'), 'utf8'));
  }
  await db.exec("INSERT INTO customers.types (name) VALUES ('cat')");
  t.mock.method(Pool.prototype, 'query', (sql, params) => db.query(sql, params));

  // Translate only the network boundary to Fastify inject; requests still traverse each
  // service's bootstrap, route handlers, serialization, business rules and SQL.
  const modelCalls = [];
  t.mock.method(globalThis, 'fetch', async (target, options = {}) => {
    const url = new URL(target);
    if (url.origin === 'http://model.test') {
      assert.equal(url.pathname, '/v1/chat/completions');
      const last = JSON.parse(options.body).messages.at(-1);
      modelCalls.push(last);
      const message = last.role === 'tool'
        ? {role: 'assistant', content: JSON.parse(last.content).map(owner => owner.firstName + ' owns ' +
          owner.pets.map(pet => pet.name).join(', ')).join('\n')}
        : {role: 'assistant', content: null, tool_calls: [{id: 'owners-list', type: 'function',
          function: {name: 'listOwners', arguments: '{}'}}]};
      return Response.json({choices: [{message}]});
    }
    const runtime = routes.get(url.origin);
    if (!runtime || offline.has(url.origin)) throw new Error('Service unavailable');
    const result = await runtime.app.inject({method: options.method || 'GET', url: url.pathname + url.search,
      headers: Object.fromEntries(new Headers(options.headers)), payload: options.body});
    const headers = new Headers();
    for (const [name, value] of Object.entries(result.headers)) {
      if (Array.isArray(value)) value.forEach(item => headers.append(name, item));
      else if (value !== undefined) headers.set(name, String(value));
    }
    const body = [204, 205, 304].includes(result.statusCode) ? null : result.rawPayload;
    return new Response(body, {headers, status: result.statusCode});
  });

  for (const [name, module] of Object.entries({customers: CustomersModule, visits: VisitsModule,
    vets: VetsModule, genai: GenaiModule, gateway: GatewayModule})) {
    const runtime = await createRuntime(name, module);
    runtimes.push(runtime);
    routes.set(serviceUrl(name), runtime);
  }
  const {app} = routes.get(serviceUrl('gateway'));
  const request = (method, url, payload) => app.inject({method, url, payload});
  const owner = {firstName: 'Jordan', lastName: 'Reed', address: '10 Main', city: 'Madison', telephone: '5550123'};
  const created = await request('POST', '/api/customer/owners', owner);
  assert.equal(created.statusCode, 201);
  const owners = '/owners/' + created.json().id;
  const pet = await request('POST', '/api/customer' + owners + '/pets', {
    name: 'Luna', typeId: 1, birthDate: '2022-05-01'});
  assert.equal(pet.statusCode, 201);
  const visits = '/api/visit' + owners + '/pets/' + pet.json().id + '/visits';
  const visit = await request('POST', visits, {description: 'Annual checkup', date: '2026-04-30'});
  assert.equal(visit.statusCode, 201);
  assert.equal((await request('POST', visits, {description: 'Invalid', date: '2026-02-31'})).statusCode, 400);
  const details = await request('GET', '/api/gateway' + owners);
  assert.equal(details.statusCode, 200);
  assert.deepEqual(details.json(), {...owner, id: created.json().id, pets: [{id: pet.json().id, name: 'Luna',
    birthDate: '2022-05-01', type: {name: 'cat'}, visits: [visit.json()]}]});
  assert.deepEqual((await request('GET', visits)).json(), [visit.json()]);

  offline.add(serviceUrl('visits'));
  const partial = await request('GET', '/api/gateway' + owners);
  assert.equal(partial.statusCode, 200);
  assert.deepEqual(partial.json().pets[0].visits, []);
  assert.equal(partial.json().pets[0].name, 'Luna');
  assert.equal((await request('GET', visits)).statusCode, 503);
  offline.delete(serviceUrl('visits'));
  assert.deepEqual((await request('GET', '/api/gateway' + owners)).json(), details.json());
  const absent = await request('GET', '/api/gateway/owners/999');
  assert.equal(absent.statusCode, 200);
  assert.equal(absent.body, '');

  const chat = await app.inject({method: 'POST', url: '/api/genai/chatclient', headers: {'content-type': 'text/plain'},
    payload: 'List owners and their pets'});
  assert.equal(chat.statusCode, 200);
  assert.equal(chat.payload, 'Jordan owns Luna');
  assert.equal(modelCalls.length, 2);
  assert.equal(modelCalls[1].tool_call_id, 'owners-list');
  assert.match([chat.headers['set-cookie']].flat().join(''), /^petclinic_chat=/);
  assert.deepEqual((await request('GET', '/api/vet/vets')).json(), []);

  for (const runtime of runtimes) {
    assert.deepEqual((await runtime.management.inject('/actuator/health')).json(), {status: 'UP'});
    assert.equal((await runtime.app.inject('/actuator/health')).statusCode, 404);
  }
  // A responding database is insufficient for readiness when a service schema is missing.
  const health = () => routes.get(serviceUrl('visits')).management.inject('/actuator/health');
  await db.exec('ALTER TABLE visits.visits RENAME TO offline_visits');
  const down = await health();
  assert.equal(down.statusCode, 503);
  assert.deepEqual(down.json(), {status: 'DOWN'});
  await db.exec('ALTER TABLE visits.offline_visits RENAME TO visits');
  assert.equal((await health()).statusCode, 200);
});
