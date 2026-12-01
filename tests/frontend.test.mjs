import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { test } from 'node:test';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const html = await readFile(new URL('../web/public/index.html', import.meta.url), 'utf8');
const { outputFiles } = await build({
  entryPoints: ['web/main.jsx'], bundle: true, write: false, platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const owner = {
  id: 3, firstName: 'Ada', lastName: 'Ward', address: '9 Elm', city: 'Madison', telephone: '123456789012',
  pets: [{ id: 8, name: 'Leo', birthDate: '2021-11-02', type: { id: 1, name: 'cat' },
    visits: [{ id: 4, date: '2025-03-08', description: 'Vaccination' }] }],
};
const other = { ...owner, id: 6, firstName: 'Ian', lastName: 'Jones', pets: [] };
const ownerUrl = '/api/customer/owners/3';
const aggregateUrl = '/api/gateway/owners/3';
const petUrl = ownerUrl + '/pets/8';
const visitsUrl = '/api/visit/owners/3/pets/8/visits';
const petTypes = [{ id: 1, name: 'cat' }, { id: 2, name: 'dog' }];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

async function until(assertion) {
  const end = Date.now() + 2000;
  let error;
  do {
    try { return assertion(); } catch (reason) { error = reason; }
    await pause(8);
  } while (Date.now() < end);
  throw error;
}

function browser(t, path, routes = {}, storedChat) {
  const dom = new JSDOM(html, { url: 'http://clinic.test/' + path, runScripts: 'outside-only' });
  const { window } = dom;
  const { document } = window;
  const calls = [];
  const unexpected = [];
  window.TextDecoder = TextDecoder;
  window.TextEncoder = TextEncoder;
  window.fetch = async (url, options = {}) => {
    const method = options.method || 'GET';
    const body = options.body && JSON.parse(options.body);
    const key = method + ' ' + url;
    calls.push({ key, body });
    if (!Object.hasOwn(routes, key)) {
      unexpected.push(key);
      return json({ message: 'Unexpected request ' + key }, 500);
    }
    const route = routes[key];
    return typeof route === 'function' ? route(body) : json(route);
  };
  if (storedChat) window.localStorage.setItem('chatMessages', storedChat);
  window.eval(outputFiles[0].text);
  t.after(() => {
    dom.window.close();
    assert.deepEqual(unexpected, []);
  });
  const one = selector => {
    const element = document.querySelector(selector);
    assert.ok(element, 'Missing ' + selector);
    return element;
  };
  const button = text => {
    const element = [...document.querySelectorAll('button,a')].find(item => item.textContent.trim().endsWith(text));
    assert.ok(element, 'Missing action ' + text);
    element.click();
  };
  const input = (selector, value) => {
    const element = one(selector);
    const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value');
    descriptor.set.call(element, value);
    element.dispatchEvent(new window.Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  };
  const content = text => until(() => assert.ok(one('main').textContent.includes(text), text));
  return { window, document, calls, one, button, input, content };
}

test('welcome, navigation, owner search, detail, and vet specialties', async t => {
  const page = browser(t, '', {
    'GET /api/customer/owners': [owner, other],
    ['GET ' + aggregateUrl]: owner,
    'GET /api/vet/vets': [{ id: 1, firstName: 'Joy', lastName: 'Lee', specialties: [{ name: 'surgery' }] }],
  });
  await page.content('Welcome to Petclinic');
  assert.equal(page.window.location.hash, '#!/welcome');
  assert.equal(page.one('main img').getAttribute('src'), '/images/pets.png');
  page.one('.navbar-toggler').click();
  await until(() => assert.equal(page.one('.navbar-toggler').getAttribute('aria-expanded'), 'true'));
  page.button('Find owners');
  await page.content('Ian Jones');
  page.input('.owner-filter', 'leo');
  await until(() => assert.equal(page.document.querySelectorAll('.owners-table tbody tr').length, 1));
  page.input('.owner-filter', 'unmatched');
  await page.content('No owners found.');
  page.input('.owner-filter', 'ward');
  page.button('Ada Ward');
  await page.content('Vaccination');
  assert.match(page.one('main').textContent, /2025 Mar 08/);
  assert.equal(page.one('a[href="#!/owners/3/pets/8/visits"]').textContent, 'Add Visit');
  page.button('Veterinarians');
  await page.content('surgery');
  page.window.history.back();
  await page.content('Vaccination');
});

test('owner create validates and posts editable fields, owner edit retains the fetched payload', async t => {
  const payloads = [];
  const page = browser(t, '#!/owners/new', {
    'POST /api/customer/owners': body => { payloads.push(body); return json({ id: 5 }, 201); },
    'GET /api/customer/owners': [owner],
    ['GET ' + ownerUrl]: owner,
    ['PUT ' + ownerUrl]: body => { payloads.push(body); return new Response(null, { status: 204 }); },
    ['GET ' + aggregateUrl]: owner,
  });
  await until(() => page.one('main form'));
  assert.equal(page.one('main form').checkValidity(), false);
  for (const [field, value] of Object.entries(owner).filter(([field]) => !['pets', 'id'].includes(field))) {
    page.input('[name=' + field + ']', value);
  }
  page.input('[name=telephone]', 'abc');
  page.button('Submit');
  assert.equal(payloads.length, 0);
  assert.equal(page.one('[name=telephone]').validity.patternMismatch, true);
  page.input('[name=telephone]', owner.telephone);
  page.button('Submit');
  await page.content('Ada Ward');
  const { id, pets, ...fields } = owner;
  assert.deepEqual(payloads[0], fields);
  page.button('Ada Ward');
  await page.content('Vaccination');
  page.button('Edit Owner');
  await until(() => assert.equal(page.one('[name=firstName]').value, owner.firstName));
  page.input('[name=city]', 'Monroe');
  page.button('Submit');
  await page.content('Owner Information');
  assert.deepEqual(payloads[1], { ...owner, city: 'Monroe' });
});

test('pet create and edit use the selected type, ISO birth date, and original owner destinations', async t => {
  const payloads = [];
  const capture = body => { payloads.push(body); return json(body); };
  const page = browser(t, '#!/owners/3/new-pet', {
    'GET /api/customer/petTypes': petTypes,
    ['GET ' + ownerUrl]: owner,
    ['POST ' + ownerUrl + '/pets']: capture,
    ['GET ' + aggregateUrl]: owner,
    ['GET ' + petUrl]: { ...owner.pets[0], owner: 'Ada Ward' },
    ['PUT ' + petUrl]: capture,
  });
  await page.content('Ada Ward');
  assert.equal(page.one('main form').checkValidity(), false);
  page.input('[name=name]', 'Biscuit');
  page.input('[name=birthDate]', '2022-10-23');
  page.input('[name=typeId]', '2');
  page.button('Submit');
  await page.content('Vaccination');
  assert.deepEqual(payloads[0], { id: 0, name: 'Biscuit', birthDate: '2022-10-23T00:00:00.000Z', typeId: '2' });
  page.button('Edit Pet');
  await until(() => page.one('[name=birthDate]'));
  await page.content('Ada Ward');
  assert.equal(page.one('[name=birthDate]').value, '2021-11-02');
  assert.equal(page.one('[name=typeId]').value, '1');
  page.input('[name=name]', 'Leon');
  page.button('Submit');
  await page.content('Vaccination');
  assert.deepEqual(payloads[1], { id: 8, name: 'Leon', birthDate: '2021-11-02T00:00:00.000Z', typeId: '1' });
});

test('visit history and create surface validation errors, retain inputs and allow resubmission', async t => {
  const attempts = [];
  const page = browser(t, '#!/owners/3/pets/8/visits', {
    ['GET ' + visitsUrl]: owner.pets[0].visits,
    ['POST ' + visitsUrl]: body => {
      attempts.push(body);
      if (attempts.length === 1) return json({ error: 'Bad Request', errors: [{ field: 'description', defaultMessage: 'is required' }] }, 400);
      return json(body, 201);
    },
    ['GET ' + aggregateUrl]: owner,
  });
  await page.content('Vaccination');
  assert.match(page.one('[name=date]').value, /^\d{4}-\d{2}-\d{2}$/);
  page.button('Add New Visit');
  assert.equal(attempts.length, 0);
  page.input('[name=date]', '2025-05-06');
  page.input('[name=description]', 'Dental check');
  page.button('Add New Visit');
  await page.content('description: is required');
  assert.equal(page.one('[name=description]').value, 'Dental check');
  page.button('Add New Visit');
  await page.content('Owner Information');
  assert.deepEqual(attempts, Array(2).fill({ date: '2025-05-06', description: 'Dental check' }));
});

test('degraded visit aggregation leaves owner and pet actions available; failed fetches can retry', async t => {
  let tries = 0;
  const page = browser(t, '#!/owners/details/3', {
    ['GET ' + aggregateUrl]: () => ++tries === 1 ? json({ message: 'Owner unavailable' }, 503)
      : json({ ...owner, pets: [{ ...owner.pets[0], visits: [] }] }),
    ['GET ' + visitsUrl]: [],
  });
  await page.content('Owner unavailable');
  page.button('Retry');
  await page.content('Add Visit');
  assert.match(page.one('main').textContent, /Leo/);
  page.button('Add Visit');
  await page.content('No previous visits.');
});

test('chat migrates an existing transcript, renders Markdown safely, persists messages and handles outages', async t => {
  const prompts = [];
  const page = browser(t, '#!/welcome', {
    'POST /api/genai/chatclient': prompt => {
      prompts.push(prompt);
      if (prompts.length === 2) return new Response('Assistant service is unavailable. Please try again later.', { status: 503 });
      if (prompts.length === 3) throw new TypeError('Network unavailable');
      return new Response('**Opening hours**\n\n- Nine to five');
    },
  }, '<div class="chat-bubble bot"><p>Welcome back!</p></div>');
  await until(() => assert.equal(page.one('.chat-bubble.bot').textContent, 'Welcome back!'));
  page.button('Chat with Us!');
  await until(() => assert.equal(Boolean(page.document.querySelector('#chatbox-input')), false));
  page.button('Chat with Us!');
  await until(() => page.one('#chatbox-input'));
  page.input('#chatbox-input', ' ');
  page.button('Send');
  assert.deepEqual(prompts, []);
  page.input('#chatbox-input', 'Open today?');
  page.button('Send');
  await until(() => assert.equal(page.one('.chat-bubble strong').textContent, 'Opening hours'));
  assert.equal(page.one('.chat-bubble li').textContent, 'Nine to five');
  assert.equal(page.one('#chatbox-input').value, '');
  page.input('#chatbox-input', '<img src=x>');
  page.button('Send');
  await until(() => assert.match(page.one('[role=log]').textContent, /Assistant service is unavailable. Please try again later./));
  page.input('#chatbox-input', 'Still there?');
  page.button('Send');
  await until(() => assert.match(page.one('[role=log]').textContent, /Chat is currently unavailable/));
  assert.equal(page.document.querySelector('.chat-bubble img'), null);
  const items = JSON.parse(page.window.localStorage.getItem('chatMessages'));
  assert.deepEqual(items.map(item => item.type), ['bot', 'user', 'bot', 'user', 'bot', 'user', 'bot']);
  assert.deepEqual(prompts, ['Open today?', '<img src=x>', 'Still there?']);
});

for (const [view, route, endpoint, reply] of [
  ['details', '/owners/details/3', aggregateUrl, () => new Response(null)],
  ['edit', '/owners/3/edit', ownerUrl, null],
  ['new pet', '/owners/3/new-pet', ownerUrl, null],
]) {
  test('missing owner on ' + view + ' offers a route back without edit actions', async t => {
    const page = browser(t, '#!' + route, {
      ['GET ' + endpoint]: reply, 'GET /api/customer/petTypes': petTypes,
      'GET /api/customer/owners': [other],
    });
    await page.content('Owner not found.');
    assert.equal(page.document.querySelectorAll('main form, main .btn').length, 0);
    page.button('Back to owners');
    await page.content('Ian Jones');
    assert.equal(page.window.location.hash, '#!/owners');
    assert.ok(page.calls.every(call => call.key.startsWith('GET ')));
  });
}
