import assert from 'node:assert/strict';
import http, { createServer } from 'node:http';
import test from 'node:test';
import { createGateway } from '../server/gateway.mjs';
import { createHttpTransport } from './http-transport.mjs';

const owner = {
  id: 1, firstName: 'George', lastName: 'Franklin', address: '110 W. Liberty',
  city: 'Madison', telephone: '1234567890', ignored: 'unused',
  pets: [
    { id: 20, name: 'Garfield', birthDate: '2013-04-04', type: { id: 1, name: 'cat' } },
    { id: 21, name: 'Odie', visits: [{ id: 1, petId: 21, description: 'Existing visit' }] },
  ],
};

async function fixtures(t) {
  const state = { calls: [], visitStatus: 200 };
  async function upstream(service, req, res) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks);
    const body = rawBody.toString();
    state.calls.push({ service, path: req.url, body, method: req.method, headers: req.headers });
    const json = (data, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (req.url === '/owners/1') return json(owner);
    if (req.url === '/owners/2') return json({ ...owner, pets: [] });
    if (req.url === '/owners/3') return json({ error: 'owner missing' }, 404);
    if (req.url === '/owners/4') return json(null);
    if (req.url === '/owners/5') return res.end();
    if (req.url === '/owners/6') return res.end('{');
    if (req.url === '/owners/7') return req.socket.destroy();
    if (req.url === '/pets/visits?petId=20,21') return json({
      items: [
        { id: 300, petId: 20, description: 'First visit', ignored: 'unused' },
        { id: 301, petId: 80, description: 'Different pet' },
      ],
    }, state.visitStatus);
    if (req.url === '/unavailable') return req.socket.destroy();
    if (req.url === '/slow') return;
    if (req.url === '/retry' && state.calls.filter(call => call.path === '/retry').length === 1) {
      return json({}, 503);
    }
    if (req.url === '/binary') {
      res.writeHead(200, {
        'set-cookie': ['a=1', 'b=2'], connection: 'X-Connection-Only', 'x-connection-only': 'remove',
      });
      return res.end(rawBody);
    }
    res.writeHead(req.url === '/always-unavailable' ? 503 : 202, { 'x-upstream': 'yes' });
    res.end(body || req.url);
  }
  const transport = createHttpTransport(t);
  t.mock.method(globalThis, 'fetch', transport.fetch);
  const previousAgent = http.globalAgent;
  http.globalAgent = transport.agent;
  t.after(() => { http.globalAgent = previousAgent; });
  for (const service of ['customers', 'vets', 'visits', 'genai']) {
    const origin = transport.origin(service, createServer((req, res) => upstream(service, req, res)));
    setEnv(t, service.toUpperCase() + '_URL', origin);
  }
  const app = await createGateway();
  t.after(() => app.close());
  const origin = transport.origin('gateway', app.getHttpServer());
  return { state, call: (path, options) => fetch(origin + path, options) };
}

function setEnv(t, key, value) {
  const previous = process.env[key];
  process.env[key] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
}

async function assertAggregate(send, state) {
  const path = '/api/gateway/owners/1';
  const response = await send(path);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.pets[0], {
    id: 20, name: 'Garfield', birthDate: '2013-04-04', type: { name: 'cat' },
    visits: [{ id: 300, petId: 20, date: null, description: 'First visit' }],
  });
  assert.equal(result.ignored, undefined);
  assert.equal(result.telephone, owner.telephone);
  assert.equal(result.pets[1].visits.length, 1);
  assert.equal(result.pets[1].visits[0].description, 'Existing visit');

  state.visitStatus = 503;
  const degraded = await send(path);
  assert.equal(degraded.status, 200);
  assert.deepEqual((await degraded.json()).pets[0].visits, []);
}

test('joins visits by pet ID and preserves the owner when visits fail', async t => {
  const { call, state } = await fixtures(t);
  await assertAggregate(call, state);
  assert.deepEqual(state.calls.slice(0, 2).map(({ path, service }) => [service, path]), [
    ['customers', '/owners/1'], ['visits', '/pets/visits?petId=20,21'],
  ]);
  const start = state.calls.length;
  assert.deepEqual((await (await call('/api/gateway/owners/2')).json()).pets, []);
  assert.deepEqual(state.calls.slice(start).map(({ path }) => path), ['/owners/2']);
  assert.equal((await call('/api/gateway/owners/3')).status, 404);
  assert.equal((await call('/api/gateway/owners/NaN')).status, 400);
  assert.equal((await call('/api/gateway/owners/1', { method: 'PUT' })).status, 405);
});

test('returns an empty 200 for a missing owner and a 502 for customer decoding or connection failures', async t => {
  const { call, state } = await fixtures(t);
  for (const [id, status] of [[4, 200], [5, 200], [6, 502], [7, 502]]) {
    const response = await call('/api/gateway/owners/' + id);
    assert.equal(response.status, status);
    assert.equal(await response.text(), '');
  }
  assert.deepEqual(state.calls.map(({ service, path }) => [service, path]), [
    ['customers', '/owners/4'], ['customers', '/owners/5'],
    ['customers', '/owners/6'], ['customers', '/owners/7'],
  ]);
});

test('proxies the four service prefixes, preserving status, body, headers and query', async t => {
  const { call, state } = await fixtures(t);
  const body = '{"name":"Garfield"}';
  for (const [prefix, service] of [['customer', 'customers'], ['visit', 'visits'], ['vet', 'vets'], ['genai', 'genai']]) {
    const path = '/pets?filter=cat%20dog&filter=bird';
    const response = await call('/api/' + prefix + path, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body,
    });
    assert.equal(response.status, 202);
    assert.equal(response.headers.get('x-upstream'), 'yes');
    assert.equal(await response.text(), body);
    assert.equal(state.calls.at(-1).path, path);
    assert.equal(state.calls.at(-1).service, service);
    assert.equal(state.calls.at(-1).method, 'PUT');
    assert.equal(state.calls.at(-1).headers['content-type'], 'application/json');
  }
  const bytes = Buffer.from([0, 255, 254, 0, 8]);
  const binary = await call('/api/visit/binary', { method: 'POST', body: bytes });
  assert.deepEqual(Buffer.from(await binary.arrayBuffer()), bytes);
  assert.deepEqual(binary.headers.getSetCookie(), ['a=1', 'b=2']);
  assert.equal(binary.headers.has('x-connection-only'), false);
  assert.equal((await call('/api/unknown/pets')).status, 404);
});

test('replays a POST once after HTTP 503 and falls back on connection or timeout errors', async t => {
  const { call, state } = await fixtures(t);
  const post = { method: 'POST', body: 'Hello' };
  const retry = await call('/api/genai/retry', post);
  assert.equal(retry.status, 202);
  assert.equal(await retry.text(), 'Hello');
  assert.deepEqual(state.calls.map(({ body }) => body), ['Hello', 'Hello']);
  assert.equal((await call('/api/genai/always-unavailable', post)).status, 503);
  assert.equal((await call('/api/genai/always-unavailable')).status, 503);
  assert.equal(state.calls.filter(({ path }) => path === '/always-unavailable').length, 3);

  setEnv(t, 'GATEWAY_TIMEOUT_MS', '150');
  for (const path of ['/unavailable', '/slow']) {
    const failed = await call('/api/genai' + path, post);
    assert.equal(failed.status, 503);
    assert.equal(await failed.text(), 'Chat is currently unavailable. Please try again later.');
    assert.match(failed.headers.get('content-type'), /text\/plain/);
  }
});

test('serves the POST fallback over HTTP', async t => {
  const { call } = await fixtures(t);
  const response = await call('/fallback', { method: 'POST' });
  assert.equal(response.status, 503);
  assert.equal(await response.text(), 'Chat is currently unavailable. Please try again later.');
  assert.equal((await call('/fallback')).status, 405);
});
