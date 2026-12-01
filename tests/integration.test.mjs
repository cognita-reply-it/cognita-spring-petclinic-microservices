import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { createClinical } from '../dist/server/clinical/app.mjs';
import { createGateway } from '../dist/server/gateway.mjs';
import { createGenai } from '../dist/server/genai/app.mjs';
import { fixtureDatabases } from './fixtures/clinical-db.mjs';
import { createHttpTransport } from './http-transport.mjs';

test('built browser and services share owner, pet and visit identities through the gateway', async t => {
  const transport = createHttpTransport(t);
  const previous = http.globalAgent;
  http.globalAgent = transport.agent;
  t.after(() => { http.globalAgent = previous; });
  t.mock.method(globalThis, 'fetch', transport.fetch);
  const databases = fixtureDatabases('mysql');
  function register(service, app) {
    const origin = transport.origin(service + '.integration.test', app.getHttpServer());
    const key = service.toUpperCase() + '_URL';
    const original = process.env[key];
    process.env[key] = origin;
    t.after(async () => {
      if (original === undefined) delete process.env[key]; else process.env[key] = original;
      await app.close();
    });
    return origin;
  }
  for (const [service, db] of Object.entries(databases)) register(service, await createClinical(service, db));
  register('genai', await createGenai({ env: { OPENAI_API_KEY: '' } }));
  const gateway = register('gateway', await createGateway());
  const call = (path, options) => transport.fetch(gateway + path, options);
  async function create(path, body) {
    const response = await call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.status, 201);
    return response.json();
  }
  const owner = await create('/api/customer/owners', {
    firstName: 'Ada', lastName: 'Smith', address: 'Oak Street', city: 'Madison', telephone: '123456789012',
  });
  assert.equal(owner.id, 11);
  const pet = await create(`/api/customer/owners/${owner.id}/pets`, {
    id: 0, name: 'Millie', typeId: '2', birthDate: '2021-02-25T00:00:00.000Z',
  });
  const visit = await create(`/api/visit/owners/${owner.id}/pets/${pet.id}/visits`, {
    date: '2026-03-01', description: 'Routine checkup',
  });
  assert.equal(visit.petId, pet.id);
  const details = await (await call('/api/gateway/owners/' + owner.id)).json();
  assert.deepEqual(details.pets[0].visits, [visit]);
  const home = await call('/');
  assert.equal(home.status, 200);
  const dom = new JSDOM(await home.text(), { url: gateway + '/#!/owners/details/11', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
  window.TextDecoder = TextDecoder;
  window.TextEncoder = TextEncoder;
  window.fetch = call;
  const script = window.document.querySelector('script[src]').getAttribute('src');
  const bundle = await call(new URL(script, gateway).pathname);
  assert.equal(bundle.status, 200);
  window.eval(await bundle.text());
  for (let i = 0; i < 100 && !window.document.querySelector('main')?.textContent.includes('Routine checkup'); i++) await pause(15);
  const screen = window.document.querySelector('main').textContent;
  for (const value of ['Ada Smith', 'Millie', 'Routine checkup']) assert.ok(screen.includes(value), value);
  const vets = await (await call('/api/vet/vets')).json();
  assert.equal(vets.length, 6);
  const chat = await call('/api/genai/chatclient', { method: 'POST', body: 'Hello' });
  assert.equal(chat.status, 200);
  assert.equal(await chat.text(), 'Chat is currently unavailable. Please try again later.');
  assert.equal((await call('/api/customer/owners', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 400);
  await databases.visits.close();
  const degraded = await call('/api/gateway/owners/' + owner.id);
  assert.equal(degraded.status, 200);
  assert.deepEqual((await degraded.json()).pets[0].visits, []);
});
