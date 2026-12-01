import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createGenai } from '../server/genai/app.mjs';
import { createHttpTransport } from './http-transport.mjs';

const vectorFile = new URL('../data/genai/vectorstore.json', import.meta.url);
const unavailable = 'Chat is currently unavailable. Please try again later.';
const owner = { firstName: 'Test', lastName: 'Owner', address: '1 Market St', city: 'Madison', telephone: '1234567890' };
const pet = { name: 'Fido', birthDate: '2021-08-03', typeId: 2 };

function call(id, name, args) {
  return { id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}
function reply(content, ...calls) {
  return { choices: [{ message: { role: 'assistant', content, ...(calls.length && { tool_calls: calls }) } }] };
}
function setEnv(t, key, value) {
  const old = process.env[key];
  process.env[key] = value;
  t.after(() => old === undefined ? delete process.env[key] : process.env[key] = old);
}

function fixture(t) {
  const transport = createHttpTransport(t);
  const logs = [];
  function upstream(name, handle) {
    return transport.origin(name, createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
      const event = { name, body, method: req.method, path: req.url, headers: req.headers };
      logs.push(event);
      const result = handle(event);
      res.writeHead(result?.status || 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    }));
  }
  const state = { chats: [], embeddings: [], owners: [], vets: [] };
  const model = upstream('model', event => {
    if (event.path.includes('chat/completions')) return state.chats.shift() ?? { status: 501 };
    if (event.path.includes('embeddings')) return { data: [{ embedding: state.embeddings.shift() }] };
    return { status: 404 };
  });
  const customers = upstream('customers', event => {
    if (state.customerError) return { status: state.customerError };
    if (event.path === '/owners' && event.method === 'GET') return state.owners;
    if (event.path === '/owners' && event.method === 'POST') {
      const added = { ...event.body, id: 8, pets: [] };
      state.owners.push(added);
      return added;
    }
    if (event.path === '/owners/8/pets' && event.method === 'POST') {
      const added = { ...event.body, id: 16, type: { id: 2, name: 'dog' }, visits: [] };
      state.owners[0].pets.push(added);
      return added;
    }
    return { status: 404 };
  });
  setEnv(t, 'CUSTOMERS_URL', customers);
  setEnv(t, 'VETS_URL', upstream('vets', () => state.vetError ? { status: state.vetError } : state.vets));
  const env = { OPENAI_API_KEY: 'test-key', OPENAI_BASE_URL: model + '/v1' };
  async function start(options = {}) {
    const app = await createGenai({ env, fetchImpl: transport.fetch, ...options });
    t.after(() => app.close());
    const origin = transport.origin('genai', app.getHttpServer());
    return (query, method = 'POST', path = '/chatclient') => transport.fetch(origin + path, {
      method, headers: { 'Content-Type': 'text/plain' }, body: query,
    });
  }
  return { state, logs, env, model, start };
}

test('chat performs owner and pet writes, reads typed results, searches the original index, and remembers the exchange', async t => {
  const { state, logs, start } = fixture(t);
  const rawIndex = await readFile(vectorFile);
  assert.equal(createHash('sha256').update(rawIndex).digest('hex'),
    '06d0dcfb6e425e2aa81c9fd2f46ee208c96829a8d6a3dbb0082ed7bde10e689c');
  const vet = Object.values(JSON.parse(rawIndex)).find(doc => doc.text.includes('Helen'));
  state.embeddings.push(vet.embedding);
  const send = await start();
  assert.equal(logs.length, 0);
  state.chats.push(
    reply(null, call('owner', 'addOwnerToPetclinic', { ownerRequest: owner })),
    reply(null, call('pet', 'addPetToOwner', { ownerId: 8, petRequest: pet })),
    reply(null, call('owners', 'listOwners', {}), call('vets', 'listVets', { vetRequest: { firstName: 'Helen' } })),
    reply('Fido belongs to Test Owner. Helen Leary specializes in radiology.'),
    reply('Helen Leary.'),
  );
  const query = 'Add Test Owner and Fido, then find Helen.';
  const first = await send(query);
  assert.equal(first.status, 200);
  assert.match(first.headers.get('content-type'), /^text\/plain/);
  const answer = await first.text();
  assert.equal(answer, 'Fido belongs to Test Owner. Helen Leary specializes in radiology.');
  assert.equal(await (await send('Who was the vet?')).text(), 'Helen Leary.');
  const chats = logs.filter(e => e.path === '/v1/chat/completions');
  assert.equal(chats[0].body.temperature, 0.7);
  assert.equal(chats[0].body.model, 'gpt-4o-mini');
  assert.equal(chats[0].headers.authorization, 'Bearer test-key');
  assert.match(chats[0].body.messages[0].content, /Spring Petclinic/);
  assert.deepEqual(chats[0].body.tools.map(item => item.function.name).sort(),
    ['addOwnerToPetclinic', 'addPetToOwner', 'listOwners', 'listVets']);
  assert.deepEqual(logs.filter(e => e.name === 'customers').map(({ method, path, body }) => [method, path, body]),
    [['POST', '/owners', owner], ['POST', '/owners/8/pets', { id: 0, ...pet }], ['GET', '/owners', null]]);
  const toolResults = chats[3].body.messages.filter(m => m.role === 'tool');
  assert.deepEqual(toolResults.map(m => m.tool_call_id), ['owner', 'pet', 'owners', 'vets']);
  assert.deepEqual(JSON.parse(toolResults[2].content), [{ id: 8, ...owner, pets: [{
    id: 16, name: 'Fido', birthDate: '2021-08-03', type: { name: 'dog' }, visits: [],
  }] }]);
  assert.equal(JSON.parse(toolResults[3].content)[0], vet.text);
  const embed = logs.find(e => e.path === '/v1/embeddings');
  assert.equal(embed.body.model, 'text-embedding-ada-002');
  assert.deepEqual(JSON.parse(embed.body.input), { id: null, firstName: 'Helen', lastName: null, specialties: null });
  assert.deepEqual(chats[4].body.messages.slice(1), [
    { role: 'user', content: query }, { role: 'assistant', content: answer }, { role: 'user', content: 'Who was the vet?' },
  ]);
});

test('missing index embeds each vet on startup, saves privately and ranks the nearest 20 or 50 documents', async t => {
  const { state, start, logs } = fixture(t);
  const directory = await mkdtemp(join(tmpdir(), 'genai-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (let id = 1; id <= 60; id++) {
    state.vets.push({ id, firstName: 'Test', lastName: 'Vet' + id, specialties: [] });
    state.embeddings.push([1, 60 - id]);
  }
  const send = await start({ vectorStorePath: join(directory, 'missing.json'), tempDir: directory });
  const [snapshotDir] = await readdir(directory);
  const snapshot = join(directory, snapshotDir, 'vectorstore.json');
  assert.equal((await stat(snapshot)).mode & 0o777, 0o600);
  assert.equal(Object.keys(JSON.parse(await readFile(snapshot))).length, 60);
  assert.equal(logs.filter(e => e.name === 'vets').length, 1);
  assert.equal(logs.filter(e => e.path === '/v1/embeddings').length, 60);
  state.embeddings.push([1, 0], [1, 0]);
  state.chats.push(reply(null, call('all', 'listVets', {}), call('some', 'listVets', { vetRequest: {} })), reply('Found vets'));
  assert.equal(await (await send('Find vets')).text(), 'Found vets');
  const messages = logs.at(-1).body.messages.filter(m => m.role === 'tool');
  for (const [i, expectedCount] of [50, 20].entries()) {
    const hits = JSON.parse(messages[i].content);
    assert.equal(hits.length, expectedCount);
    assert.match(hits[0], /^\{id=60,/);
    assert.ok(hits.at(-1).startsWith('{id=' + (61 - expectedCount) + ','));
  }
  assert.equal(logs.findLast(e => e.path === '/v1/embeddings' && e.body.input === 'null').body.input, 'null');
});

test('startup surfaces malformed local indexes and unavailable vet service during rebuild', async t => {
  const { state, start, logs } = fixture(t);
  const directory = await mkdtemp(join(tmpdir(), 'genai-broken-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const vectorStorePath = join(directory, 'index.json');
  await writeFile(vectorStorePath, '{invalid');
  await assert.rejects(start({ vectorStorePath }), SyntaxError);
  assert.equal(logs.length, 0);
  state.vetError = 503;
  await assert.rejects(start({ vectorStorePath: join(directory, 'missing.json') }), /503/);
});

test('invalid input and downstream failures preserve the direct chat contract', async t => {
  const { start, state, logs } = fixture(t);
  const send = await start();
  assert.equal((await send('')).status, 400);
  assert.equal((await send(undefined, 'GET')).status, 405);
  assert.equal((await send(undefined, 'GET', '/missing')).status, 404);
  assert.equal(logs.length, 0);
  state.customerError = 503;
  state.chats.push(reply(null, call('owners', 'listOwners', {})), { status: 429 },
    reply(null, call('bad', 'unknownTool', {})), reply(null, call('search', 'listVets', {})));
  state.embeddings.push([1]);
  for (const query of ['Clinical service unavailable', 'Model is busy', 'Unknown tool', 'Different embedding dimensions']) {
    const response = await send(query);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), unavailable);
  }
  const withoutKey = await start({ env: {} });
  const count = logs.length;
  assert.equal(await (await withoutKey('Hello')).text(), unavailable);
  assert.equal(logs.length, count);
});

test('Azure sends deployment-specific chat and embedding requests and the configured API version', async t => {
  const { start, model, logs, state } = fixture(t);
  const doc = Object.values(JSON.parse(await readFile(vectorFile)))[0];
  const send = await start({ env: { AI_PROVIDER: 'azure', AZURE_OPENAI_ENDPOINT: model, AZURE_OPENAI_KEY: 'azure-key',
    AZURE_OPENAI_EMBEDDING_DEPLOYMENT: 'vet-index', AZURE_OPENAI_API_VERSION: '2024-06-01' } });
  state.chats.push(reply(null, call('lookup', 'listVets', {})), reply('Done'));
  state.embeddings.push(doc.embedding);
  assert.equal(await (await send('Which vets?')).text(), 'Done');
  assert.deepEqual(logs.map(e => e.path), [
    '/openai/deployments/gpt-4o/chat/completions?api-version=2024-06-01',
    '/openai/deployments/vet-index/embeddings?api-version=2024-06-01',
    '/openai/deployments/gpt-4o/chat/completions?api-version=2024-06-01',
  ]);
  assert.ok(logs.every(e => e.headers['api-key'] === 'azure-key' && !e.headers.authorization));
});
