const test = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { NestFactory } = require('@nestjs/core');
const { FastifyAdapter } = require('@nestjs/platform-fastify');
const { GenaiModule } = require('../dist/services/genai/module');
const { serviceUrl } = require('../dist/services/platform/config');

const fallback = 'Chat is currently unavailable. Please try again later.';
const owner = { firstName: 'Alex', lastName: 'Jones', address: '1 Main St', city: 'Madison', telephone: '5551234567' };
const pet = { name: 'Sonny', birthDate: '2020-03-05', typeId: 2 };

function call(name, args = {}) {
  return { id: 'call-' + name, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}
function toolRequests(...calls) {
  return { role: 'assistant', content: null, tool_calls: calls };
}
function answer(content) {
  return { role: 'assistant', content };
}
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

async function fixture(t, respond, settings = {}) {
  const variables = {
    AI_PROVIDER: 'openai', OPENAI_API_KEY: 'fixture-key', OPENAI_MODEL: 'fixture-chat',
    OPENAI_EMBEDDING_MODEL: 'fixture-embed', OPENAI_BASE_URL: 'http://provider.test/v1', ...settings,
  };
  for (const [key, value] of Object.entries(variables)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => previous === undefined ? delete process.env[key] : process.env[key] = previous);
  }
  const state = { owners: [], vets: [], requests: [], conversations: [], embeddingBatches: [], failures: new Set() };
  const customers = serviceUrl('customers').replace(/\/+$/, '');
  const vets = serviceUrl('vets').replace(/\/+$/, '');
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = init.body && JSON.parse(init.body);
    const path = new URL(url).pathname;
    state.requests.push({ url, path, method: init.method, redirect: init.redirect, headers: init.headers, body });
    if (state.failures.has(path)) return json({ error: 'fixture failure' }, 503);
    if (path.endsWith('/chat/completions')) {
      state.conversations.push(body);
      return json({ choices: [{ message: respond(body, state) }] });
    }
    if (path.endsWith('/embeddings')) {
      state.embeddingBatches.push(body.input);
      // A deterministic two-dimensional embedding lets us distinguish specialties.
      return json({ data: body.input.map((input, index) => ({
        index, embedding: input.includes('radiology') ? [1, 0] : [0, 1],
      })).reverse() });
    }
    if (url === vets + '/vets' && init.method === 'GET') return json(state.vets);
    if (url === customers + '/owners') {
      if (init.method === 'GET') return json(state.owners);
      if (init.method === 'POST') {
        const saved = { ...body, id: 41 + state.owners.length, pets: [] };
        state.owners.push(saved);
        return json(saved, 201);
      }
    }
    if (url === customers + '/owners/41/pets' && init.method === 'POST') {
      const saved = { ...body, id: 72 };
      state.owners[0].pets.push(saved);
      return json(saved, 201);
    }
    return json({ error: 'unexpected service request' }, 404);
  });
  const app = await NestFactory.create(GenaiModule, new FastifyAdapter(), { logger: false });
  t.after(() => app.close());
  await app.init();
  const server = app.getHttpAdapter().getInstance();
  const post = (query, cookie, type = 'application/json') => server.inject({
    method: 'POST', url: '/chatclient',
    headers: { 'content-type': type, ...(cookie ? { cookie } : {}) },
    payload: type === 'application/json' ? JSON.stringify(query) : query,
  });
  return { post, state };
}

test('browser chat executes owner and pet writes and reads through clinical service URLs', async t => {
  const { post, state } = await fixture(t, ({ messages, tools }) => {
    const last = messages.at(-1);
    if (last.role === 'user') {
      assert.deepEqual(tools.map(t => t.function.name).sort(),
        ['addOwnerToPetclinic', 'addPetToOwner', 'listOwners', 'listVets']);
      return toolRequests(call('addOwnerToPetclinic', { ownerRequest: owner }));
    }
    if (last.tool_call_id === 'call-addOwnerToPetclinic') {
      return toolRequests(call('addPetToOwner', { ownerId: JSON.parse(last.content).id, petRequest: pet }));
    }
    if (last.tool_call_id === 'call-addPetToOwner') return toolRequests(call('listOwners'));
    const saved = JSON.parse(last.content)[0];
    return answer(saved.firstName + ' owns ' + saved.pets[0].name);
  });
  const reply = await post('Register Alex and Sonny');
  assert.equal(reply.statusCode, 200);
  assert.match(reply.headers['content-type'], /^text\/plain/);
  assert.equal(reply.payload, 'Alex owns Sonny');
  assert.deepEqual(state.owners, [{ ...owner, id: 41, pets: [{ ...pet, id: 72 }] }]);
  assert.equal(state.conversations.length, 4);
  assert.ok(state.requests.every(request => request.redirect === 'error'));
  const chat = state.requests[0];
  assert.equal(chat.url, 'http://provider.test/v1/chat/completions');
  assert.equal(chat.headers.authorization, 'Bearer fixture-key');
  assert.equal(chat.body.model, 'fixture-chat');
});

test('vet similarity search refreshes changed and removed records and reuses existing embeddings', async t => {
  const { post, state } = await fixture(t, ({ messages }) => {
    const last = messages.at(-1);
    if (last.role === 'tool') return answer(last.content);
    return toolRequests(call('listVets', last.content === 'all' ? {}
      : { vetRequest: { specialties: [{ name: 'radiology' }] } }));
  });
  state.vets = Array.from({ length: 52 }, (_, i) => ({ id: i + 1, firstName: 'Vet', lastName: String(i),
    specialties: [{ name: i === 51 ? 'radiology' : 'surgery' }] }));
  const search = async query => JSON.parse((await post(query)).payload).map(document => JSON.parse(document));
  const first = await search('radiology');
  assert.equal(first.length, 20);
  assert.equal(first[0].id, 52);
  assert.deepEqual(state.embeddingBatches.map(batch => batch.length), [52, 1]);
  assert.equal(state.requests.find(r => r.path.endsWith('/embeddings')).body.model, 'fixture-embed');
  assert.equal((await search('all')).length, 50);
  assert.equal(state.embeddingBatches.length, 2);
  state.vets.pop();
  state.vets[40].specialties[0].name = 'radiology';
  const updated = await search('radiology');
  assert.equal(updated[0].id, 41);
  assert.ok(updated.every(vet => vet.id !== 52));
  assert.deepEqual(state.embeddingBatches.map(batch => batch.length), [52, 1, 1, 1]);
});

test('Azure OpenAI uses the configured chat and embedding deployments at runtime', async t => {
  const { post, state } = await fixture(t, ({ messages }) => messages.at(-1).role === 'tool'
    ? answer(JSON.parse(messages.at(-1).content)[0]) : toolRequests(call('listVets')), {
    AI_PROVIDER: 'azure', AZURE_OPENAI_ENDPOINT: 'http://azure.test/', AZURE_OPENAI_KEY: 'fixture-azure',
    AZURE_OPENAI_CHAT_DEPLOYMENT: 'clinic-chat', AZURE_OPENAI_EMBEDDING_DEPLOYMENT: 'clinic-index',
    AZURE_OPENAI_API_VERSION: '2024-10-21',
  });
  state.vets = [{ id: 15, firstName: 'New', lastName: 'Vet', specialties: [] }];
  const reply = await post('vets', undefined, 'text/plain');
  assert.deepEqual(JSON.parse(reply.payload), state.vets[0]);
  const azure = state.requests.filter(r => r.url.startsWith('http://azure.test/'));
  assert.deepEqual(azure.map(r => r.url), ['clinic-chat/chat/completions', 'clinic-index/embeddings',
    'clinic-chat/chat/completions'].map(suffix => 'http://azure.test/openai/deployments/' + suffix + '?api-version=2024-10-21'));
  assert.ok(azure.every(r => r.headers['api-key'] === 'fixture-azure' && r.headers.authorization === undefined));
});

test('conversation history is limited to ten messages and isolated by server-issued cookie', async t => {
  const { post, state } = await fixture(t, ({ messages }) => answer(messages.filter(m => m.role === 'user')
    .map(m => m.content).join(' / ')));
  const reply = await post('private', 'petclinic_chat=' + '0'.repeat(64));
  const cookieHeader = reply.headers['set-cookie'];
  assert.match(cookieHeader, /^petclinic_chat=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1800$/);
  const cookie = cookieHeader.split(';')[0];
  assert.notEqual(cookie, 'petclinic_chat=' + '0'.repeat(64));
  assert.equal((await post('next', cookie)).payload, 'private / next');
  assert.equal((await post('other')).payload, 'other');
  for (let i = 0; i < 8; i++) await post(String(i), cookie);
  assert.deepEqual(state.conversations.at(-1).messages.filter(m => m.role === 'user').map(m => m.content),
    ['2', '3', '4', '5', '6', '7']);
});

test('chat returns exact legacy fallback on upstream, tool and input failures', async t => {
  const { post, state } = await fixture(t, ({ messages }) => {
    switch (messages.at(-1).content) {
      case 'owners': return toolRequests(call('listOwners'));
      case 'bad pet': return toolRequests(call('addPetToOwner', { ownerId: '../invalid', petRequest: pet }));
      default: return toolRequests(call('unknown'));
    }
  });
  state.failures.add('/v1/chat/completions');
  const failed = await post('first');
  assert.equal(failed.statusCode, 200);
  assert.equal(failed.payload, fallback);
  state.failures.clear();
  state.failures.add('/owners');
  for (const input of ['owners', 'bad pet', 'unknown tool', '', { query: 'wrong type' }]) {
    assert.equal((await post(input)).payload, fallback);
  }
  assert.deepEqual(state.requests.filter(r => !r.path.startsWith('/v1/')).map(r => r.path), ['/owners']);
});

test('explicit default OpenAI URL requires a key before sending the prompt', async t => {
  const { post, state } = await fixture(t, () => answer('unexpected provider call'), {
    OPENAI_BASE_URL: 'https://api.openai.com/v1', OPENAI_API_KEY: '',
  });
  assert.equal((await post('fixture question')).payload, fallback);
  assert.equal(state.requests.length, 0);
});
