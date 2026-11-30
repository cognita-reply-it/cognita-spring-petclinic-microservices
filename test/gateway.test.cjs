const {after, before, beforeEach, test} = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const {NestFactory} = require('@nestjs/core');
const {FastifyAdapter} = require('@nestjs/platform-fastify');
const {GatewayModule} = require('../dist/services/gateway/module');
const {Circuit} = require('../dist/services/gateway/circuit');

const backends = ['customers', 'visits', 'vets', 'genai', 'admin', 'web'];
const originalFetch = globalThis.fetch;
const originalUrls = {};
const calls = [];
const responders = new Map();
let app;
let gateway;

before(async () => {
  for (const name of backends) {
    const key = name.toUpperCase() + '_URL';
    originalUrls[key] = process.env[key];
    process.env[key] = 'http://' + name + '.test';
  }
  globalThis.fetch = async (target, options) => {
    const url = new URL(target);
    const backend = url.hostname.split('.')[0];
    const call = {backend, url, ...options};
    calls.push(call);
    const responder = responders.get(backend);
    assert.ok(responder, 'Unexpected destination ' + url);
    return responder(call);
  };
  app = await NestFactory.create(GatewayModule, new FastifyAdapter(), {logger: false});
  await app.init();
  gateway = app.getHttpAdapter().getInstance();
  await gateway.ready();
});

beforeEach(() => {
  calls.length = 0;
  responders.clear();
});

after(async () => {
  try {
    await app?.close();
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(originalUrls)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('owner details joins by pet ID, retaining legacy fields and existing visits', async () => {
  const owner = {id: 1, firstName: 'George', lastName: 'Franklin', address: '1 Main',
    city: 'Madison', telephone: '123', internal: 'unused',
    pets: [{id: 20, name: 'Garfield', birthDate: '2018-01-01', type: {id: 1, name: 'cat'}},
      {id: 18, name: 'Max', birthDate: '2017-01-01', type: {id: 2, name: 'dog'},
        visits: [{id: 1, petId: 18, description: 'First', date: '2020-01-01'}]}]};
  responders.set('customers', ({url}) => {
    assert.equal(url.pathname, '/owners/1');
    return Response.json(owner);
  });
  responders.set('visits', ({url}) => {
    assert.equal(url.pathname, '/pets/visits');
    assert.equal(url.searchParams.get('petId'), '20,18');
    return Response.json({items: [
      {id: 2, petId: 18, date: '2021-01-01', description: 'Checkup'},
      {id: 3, petId: 20, date: '2022-02-02', description: 'Vaccination'},
      {id: 4, petId: 99, date: '2022-02-02', description: 'Other'},
    ]});
  });
  const result = await gateway.inject('/api/gateway/owners/1');
  assert.equal(result.statusCode, 200);
  const details = result.json();
  assert.equal(details.lastName, 'Franklin');
  assert.equal(details.internal, undefined);
  assert.deepEqual(details.pets[0].type, {name: 'cat'});
  assert.deepEqual(details.pets.map(pet => pet.visits.map(v => v.id)), [[3], [1, 2]]);

  responders.set('visits', () => {throw new Error('Visits offline')});
  const partial = await gateway.inject('/api/gateway/owners/1');
  assert.equal(partial.statusCode, 200);
  assert.deepEqual(partial.json().pets.map(pet => pet.visits.map(v => v.id)), [[], [1]]);
});

test('invalid owner ID and customer 404 do not query visits', async () => {
  assert.equal((await gateway.inject('/api/gateway/owners/oops')).statusCode, 400);
  assert.equal(calls.length, 0);
  responders.set('customers', () => Response.json({message: 'missing'}, {status: 404}));
  const result = await gateway.inject('/api/gateway/owners/43210');
  assert.equal(result.statusCode, 404);
  assert.equal(result.json().message, 'missing');
  assert.deepEqual(calls.map(call => call.backend), ['customers']);
});

test('public proxies strip API aliases and pass query, method, success and error responses', async () => {
  responders.set('vets', () => Response.json([{id: 1}]));
  responders.set('visits', () => Response.json({items: []}));
  responders.set('customers', () => new Response(null, {status: 204}));
  assert.deepEqual((await gateway.inject('/api/vet/vets')).json(), [{id: 1}]);
  assert.deepEqual((await gateway.inject('/api/visit/pets/visits?petId=1,2')).json(), {items: []});
  assert.equal((await gateway.inject({url: '/api/customer/owners/1', method: 'PUT',
    headers: {host: 'clinic.test', origin: 'http://clinic.test'}, payload: {city: 'Madison'}})).statusCode, 204);
  assert.deepEqual(calls.map(({url}) => url.pathname + url.search), ['/vets', '/pets/visits?petId=1,2', '/owners/1']);
  assert.deepEqual(JSON.parse(calls[2].body), {city: 'Madison'});
});

test('POST retries once on a received 503 and returns the successful response', async () => {
  responders.set('visits', () => calls.length === 1 ? new Response(null, {status: 503}) :
    Response.json({id: 12}, {status: 201}));
  const response = await gateway.inject({method: 'POST', url: '/api/visit/owners/1/pets/20/visits',
    payload: {description: 'Checkup'}});
  assert.equal(response.statusCode, 201);
  assert.deepEqual(response.json(), {id: 12});
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body, calls[1].body);
});

test('GET 503, POST 400, and a lost POST response are never retried', async () => {
  responders.set('customers', () => new Response(null, {status: 503}));
  assert.equal((await gateway.inject('/api/customer/owners')).statusCode, 503);
  responders.set('customers', () => new Response(null, {status: 400}));
  assert.equal((await gateway.inject({method: 'POST', url: '/api/customer/owners', payload: {}})).statusCode, 400);
  responders.set('customers', () => {throw new Error('Connection closed')});
  assert.equal((await gateway.inject({method: 'POST', url: '/api/customer/owners', payload: {}})).statusCode, 503);
  assert.equal(calls.length, 3);
});

test('legacy JSON and text chat requests retain their content and isolate session cookies', async () => {
  responders.set('genai', () => new Response('Hello', {headers: {'Set-Cookie':
    'petclinic_chat=next-id; HttpOnly; SameSite=Lax; Path=/'}}));
  for (const [type, body] of [['application/json', '"query"'], ['text/plain', 'query']]) {
    const result = await gateway.inject({method: 'POST', url: '/api/genai/chatclient',
      headers: {'content-type': type, cookie: 'other=unrelated; petclinic_chat=chat-id',
        authorization: 'Basic unrelated'}, payload: body});
    assert.equal(result.statusCode, 200);
    assert.equal(result.payload, 'Hello');
    assert.match([result.headers['set-cookie']].flat().join(''), /^petclinic_chat=next-id;/);
    const sent = calls.at(-1);
    assert.equal(sent.body, body);
    assert.equal(sent.headers.get('cookie'), 'petclinic_chat=chat-id');
    assert.equal(sent.headers.has('authorization'), false);
  }
  responders.set('genai', () => new Response(null, {status: 503}));
  const result = await gateway.inject({method: 'POST', url: '/api/genai/chatclient',
    headers: {'content-type': 'text/plain'}, payload: 'query'});
  assert.equal(calls.length, 4);
  assert.equal(result.statusCode, 503);
  assert.equal(result.payload, 'Chat is currently unavailable. Please try again later.');
});

test('public pages, binary static assets and admin retain content types and auth challenge', async () => {
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  responders.set('web', ({url}) => url.pathname === '/images/pets.png'
    ? new Response(png, {headers: {'content-type': 'image/png'}})
    : new Response('<html>PetClinic</html>', {headers: {'content-type': 'text/html'}}));
  for (const path of ['/', '/owners/details/1', '/vets']) {
    const result = await gateway.inject(path);
    assert.equal(result.statusCode, 200);
    assert.equal(result.payload, '<html>PetClinic</html>');
    assert.match(result.headers['content-type'], /^text\/html/);
  }
  const image = await gateway.inject('/images/pets.png');
  assert.equal(image.headers['content-type'], 'image/png');
  assert.deepEqual(image.rawPayload, Buffer.from(png));
  responders.set('admin', () => new Response(null, {status: 401,
    headers: {'www-authenticate': 'Basic realm="PetClinic"'}}));
  const result = await gateway.inject({url: '/admin/services', headers: {
    authorization: 'Basic test', cookie: 'petclinic_chat=chat-id'}});
  assert.equal(result.statusCode, 401);
  assert.equal(result.headers['www-authenticate'], 'Basic realm="PetClinic"');
  assert.equal(calls.at(-1).url.pathname, '/admin/services');
  assert.equal(calls.at(-1).headers.get('authorization'), 'Basic test');
  assert.equal(calls.at(-1).headers.has('cookie'), false);
});

test('management, unknown API aliases and cross-origin writes stay outside the proxy', async () => {
  for (const url of ['/actuator/health', '/metrics', '/api/visit/actuator/health', '/api/other/owners']) {
    assert.equal((await gateway.inject(url)).statusCode, 404, url);
  }
  const result = await gateway.inject({method: 'POST', url: '/api/customer/owners',
    headers: {origin: 'https://other.test'}, payload: {}});
  assert.equal(result.statusCode, 403);
  assert.equal(calls.length, 0);
});

test('redirects within a backend are rebased to its public alias', async () => {
  responders.set('customers', () => new Response(null, {status: 307, headers: {location: '/owners/7'}}));
  const result = await gateway.inject('/api/customer/owners');
  assert.equal(result.statusCode, 307);
  assert.equal(result.headers.location, '/api/customer/owners/7');
  responders.set('customers', () => Response.redirect('https://other.test/'));
  assert.equal((await gateway.inject('/api/customer/owners')).statusCode, 502);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.redirect === 'manual'));
});

test('breaker opens after its failure threshold, then probes and closes after recovery', async t => {
  t.mock.timers.enable({apis: ['Date'], now: 1_000_000});
  const circuit = new Circuit();
  let count = 0;
  const record = healthy => circuit.run(async () => {count++; return healthy}, value => !value);
  for (let n = 0; n < 100; n++) await record(false);
  await assert.rejects(record(true), /Circuit open/);
  assert.equal(count, 100);
  t.mock.timers.tick(60_000);
  for (let n = 0; n < 11; n++) assert.equal(await record(true), true);
  assert.equal(count, 111);
});
