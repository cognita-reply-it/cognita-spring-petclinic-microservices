const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// Load the same TSX files Next builds, so assertions exercise the production views.
function compile(module, filename) {
  const source = fs.readFileSync(filename, 'utf8');
  const result = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(result.outputText, filename);
}
require.extensions['.tsx'] = compile;
require.extensions['.ts'] = compile;
const Clinic = require('../web/components/Clinic').default;
const { OwnerTable, OwnerRecord, OwnerFields } = require('../web/components/Owners');
const { PetFields, VetTable } = require('../web/components/Care');
const { Loaded } = require('../web/components/Shared');
const { MessageText, readMessages } = require('../web/components/Chat');
const { routeFor, filterOwners, saveOwner, savePet, saveVisit, chatReply, request } = require('../web/lib/clinic');

function render(component, props) { return renderToStaticMarkup(React.createElement(component, props)); }
function form(fields) {
  const data = new FormData();
  Object.entries(fields).forEach(([name, value]) => data.set(name, value));
  return data;
}
const type = { id: 2, name: 'dog' };
const pet = {
  id: 9, name: 'Milo', type, birthDate: '2020-03-09', owner: 'Jo Smith',
  visits: [{ id: 5, date: '2026-07-21', description: 'Annual check' }],
};
const owner = {
  id: 3, firstName: 'Jo', lastName: 'Smith', telephone: '905554443322',
  address: '42 North Road', city: 'Madison', pets: [pet],
};

test('direct and historical links select each clinic workflow', () => {
  const cases = [
    ['/welcome', 'welcome', 'Welcome to PetClinic'], ['/owners', 'owners', 'Owners'],
    ['/owners/new', 'newOwner', 'Register Owner'], ['/owners/details/3', 'owner', 'Owner Information'],
    ['/owners/3/edit', 'editOwner', 'Edit Owner'], ['/owners/3/new-pet', 'newPet', 'Add New Pet'],
    ['/owners/3/pets/9', 'editPet', 'Edit Pet'], ['/owners/3/pets/9/visits', 'visits', 'Visits'],
    ['/vets', 'vets', 'Veterinarians'],
  ];
  for (const [path, screen, heading] of cases) {
    const direct = routeFor(path);
    assert.equal(direct.screen, screen);
    assert.deepEqual(routeFor('/', '#!' + path), direct);
    assert.deepEqual(routeFor('/index.html', '#' + path), direct);
    assert.match(render(Clinic, { initialPath: path }), new RegExp('<h1>' + heading + '</h1>'));
  }
  assert.deepEqual(routeFor('/', '#!/owners/3/pets/9/visits'), { screen: 'visits', owner: '3', pet: '9' });
  assert.equal(routeFor('/owners/details/3/invalid').screen, 'welcome');
  assert.equal(routeFor('/owners/abc/pets/9').screen, 'welcome');
});

test('directory filters nested pet fields and renders linked owner, vet and visit records', () => {
  for (const query of ['sMiTh', 'jo SMITH', 'MILO', 'dog', 'Madison', '5544']) {
    assert.deepEqual(filterOwners([owner], query), [owner]);
  }
  assert.deepEqual(filterOwners([owner], 'other'), []);
  const second = { ...owner, id: 4, lastName: 'Jones', pets: [] };
  assert.deepEqual(filterOwners([owner, second], '!DOG'), [second]);
  assert.deepEqual(filterOwners([owner, second], '!!dog'), [owner]);
  const list = render(OwnerTable, { owners: [owner] });
  assert.match(list, /href="\/owners\/details\/3">Jo Smith/);
  assert.match(list, /42 North Road/);
  assert.match(list, /Milo/);
  assert.match(render(OwnerTable, { owners: [] }), /No owners found/);
  const record = render(OwnerRecord, { owner });
  for (const path of ['/owners/3/edit', '/owners/3/new-pet', '/owners/3/pets/9', '/owners/3/pets/9/visits']) {
    assert.ok(record.includes('href="' + path + '"'), path);
  }
  for (const field of ['2020 Mar 09', '2026 Jul 21', 'Annual check', 'dog']) assert.ok(record.includes(field));
  const vets = render(VetTable, { vets: [{ id: 1, firstName: 'Jane', lastName: 'Stone', specialties: [ { id: 1, name: 'radiology' } ] }] });
  assert.match(vets, /Jane Stone/);
  assert.match(vets, /radiology/);
});

test('forms preserve existing values, required inputs and phone and date constraints', () => {
  const edit = render(OwnerFields, { owner });
  for (const key of ['firstName', 'lastName', 'address', 'city', 'telephone']) {
    const input = edit.match(new RegExp('<input[^>]*name="' + key + '"[^>]*>'))[0];
    assert.ok(input.includes('required=""'), key);
    assert.ok(input.includes('value="' + owner[key] + '"'), key);
  }
  assert.ok(edit.includes('pattern="[0-9]{12}"'));
  assert.match(edit, /maxLength="12"/i);
  const editPet = render(PetFields, { owner: '3', ownerName: pet.owner, pet, types: [{ id: 1, name: 'cat' }, type] });
  assert.match(editPet, /value="2020-03-09"/);
  assert.match(editPet, /<option value="2" selected="">dog/);
  const visits = render(Clinic, { initialPath: '/owners/3/pets/9/visits' });
  assert.match(visits, /<textarea[^>]*name="description"[^>]*required/);
  assert.match(visits, /type="date"[^>]*value="\d{4}-\d\d-\d\d"/);
});

test('owner, pet and visit submissions send gateway payloads and navigate after success', async t => {
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    calls.push([options.method, url, JSON.parse(options.body)]);
    assert.equal(options.headers['Content-Type'], 'application/json');
    return new Response(null, { status: 204 });
  });
  const fields = { firstName: 'Jo', lastName: 'Smith', address: '42 North Road', city: 'Madison', telephone: '905554443322' };
  const petFields = { name: 'Milo', birthDate: pet.birthDate, typeId: '2' };
  const visitFields = { date: '2026-07-21', description: 'Annual check' };
  assert.equal(await saveOwner(form(fields)), '/owners');
  assert.equal(await saveOwner(form(fields), owner), '/owners/details/3');
  assert.equal(await savePet(form(petFields), '3'), '/owners/details/3');
  assert.equal(await savePet(form(petFields), '3', pet), '/owners/details/3');
  assert.equal(await saveVisit(form(visitFields), '3', '9'), '/owners/details/3');
  assert.deepEqual(calls, [
    ['POST', '/api/customer/owners', fields], ['PUT', '/api/customer/owners/3', owner],
    ['POST', '/api/customer/owners/3/pets', { ...petFields, id: 0 }],
    ['PUT', '/api/customer/owners/3/pets/9', { ...petFields, id: 9 }],
    ['POST', '/api/visit/owners/3/pets/9/visits', visitFields],
  ]);
});

test('backend validation errors reject the save and appear in the rendered alert', async t => {
  const failure = { error: 'Bad Request', errors: [{ field: 'telephone', defaultMessage: 'must contain digits' }] };
  t.mock.method(global, 'fetch', async () => Response.json(failure, { status: 400 }));
  await assert.rejects(saveOwner(form({ telephone: 'bad' })), /telephone: must contain digits/);
  const message = await request('/api/customer/owners/99').then(() => assert.fail(), error => error.message);
  const html = render(Loaded, { state: { error: message }, children: () => 'owner record' });
  assert.match(html, /role="alert"/);
  assert.match(html, /Bad Request\ntelephone: must contain digits/);
  assert.doesNotMatch(html, /owner record/);
});

test('an empty or JSON-null owner response renders a missing record in every dependent screen', async t => {
  const shared = require('../web/components/Shared');
  const { EditOwner, OwnerDetails } = require('../web/components/Owners');
  const { PetForm } = require('../web/components/Care');
  let response;
  let data;
  t.mock.method(global, 'fetch', async () => response);
  t.mock.method(shared, 'useData', url => ({ data: url.endsWith('/petTypes') ? [type] : data }));
  for (response of [new Response(null), Response.json(null)]) {
    data = await request('/api/customer/owners/99');
    for (const [component, props] of [
      [EditOwner, { id: '99' }], [OwnerDetails, { id: '99' }], [PetForm, { owner: '99' }],
    ]) {
      const view = render(component, props);
      assert.match(view, /role="alert">Record not found\./);
      assert.doesNotMatch(view, /<form\b|<a\s/);
    }
  }
});

test('chat exchanges JSON string prompts for text, reports outages and safely renders stored messages', async t => {
  const mock = t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, '/api/genai/chatclient');
    assert.equal(options.method, 'POST');
    assert.equal(options.body, JSON.stringify('List vets'));
    return new Response('**Clinic**\n- [Owners](/owners)');
  });
  const reply = await chatReply('List vets');
  const text = reply + '\n<script>alert(1)</script>\n[bad](javascript:alert)\n<img onerror=x>';
  const items = readMessages(JSON.stringify([{ role: 'bot', text }, { role: 'untrusted', text: 'bad' }]));
  assert.deepEqual(items, [{ role: 'bot', text }]);
  assert.deepEqual(readMessages('not a conversation'), []);
  const html = render(MessageText, { text: items[0].text });
  assert.match(html, /<strong>Clinic<\/strong>/);
  assert.match(html, /<ul><li><a href="\/owners">Owners<\/a>/);
  assert.doesNotMatch(html, /<script|<img|href="javascript:/);
  assert.match(html, /&lt;script&gt;/);
  mock.mock.mockImplementation(async () => new Response('offline', { status: 503 }));
  await assert.rejects(chatReply('List vets'), /Chat is currently unavailable/);
});
