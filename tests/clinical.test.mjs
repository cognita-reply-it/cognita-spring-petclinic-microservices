import test from 'node:test';
import assert from 'node:assert/strict';
import { createClinical } from '../server/clinical/app.mjs';
import { cacheDuration } from '../server/clinical/vets.mjs';
import { fixtureDatabase } from './fixtures/clinical-db.mjs';
import { createHttpTransport } from './http-transport.mjs';

async function clinical(t, service, profile) {
  const db = await fixtureDatabase(service, profile);
  const app = await createClinical(service, db);
  t.after(() => app.close());
  const transport = createHttpTransport(t);
  const origin = transport.origin(service, app.getHttpServer());
  const fetch = (path, method = 'GET', data) => transport.fetch(origin + path, {
    method,
    headers: data === undefined ? {} : { 'content-type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  async function json(path, method, data, status = 200) {
    const response = await fetch(path, method, data);
    assert.equal(response.status, status);
    return response.json();
  }
  return { db, fetch, json };
}

for (const profile of ['hsqldb', 'mysql']) {
  test(profile + ' customers preserve owner identities, sorted pets, pet types and detail shapes', async t => {
    const { json, fetch } = await clinical(t, 'customers', profile);
    const owners = await json('/owners');
    assert.equal(owners.length, 10);
    const owner = await json('/owners/2');
    assert.deepEqual(owner, owners.find(o => o.id === 2));
    const basil = {
      id: 2, name: 'Basil', birthDate: (profile === 'mysql' ? '2002' : '2012') + '-08-06',
      type: { id: 6, name: 'hamster' },
    };
    assert.deepEqual(owner, {
      id: 2, firstName: 'Betty', lastName: 'Davis', address: '638 Cardinal Ave.',
      city: 'Sun Prairie', telephone: '6085551749', pets: [basil],
    });
    assert.deepEqual(await json('/owners/999/pets/2'), { ...basil, owner: 'Betty Davis' });
    assert.deepEqual(owners.find(o => o.id === 3).pets.map(p => p.name), ['Jewel', 'Rosy']);
    assert.deepEqual((await json('/petTypes')).map(type => type.name), ['bird', 'cat', 'dog', 'hamster', 'lizard', 'snake']);
    assert.equal(await json('/owners/999'), null);
    assert.equal((await fetch('/owners/abc')).status, 400);
    assert.equal((await fetch('/owners/0')).status, 400);
    assert.equal((await fetch('/owners/1/pets/999')).status, 404);
  });

  test(profile + ' customer and pet writes use database identities and enforce the original request contracts', async t => {
    const { json, fetch } = await clinical(t, 'customers', profile);
    const details = { firstName: 'Kay', lastName: 'Stone', address: '8 Elm', city: 'Madison', telephone: '000123456789' };
    const owner = await json('/owners', 'POST', { id: 2, pets: [{ id: 9 }], ...details }, 201);
    assert.ok(owner.id > 10);
    assert.deepEqual(owner, { ...details, pets: [], id: owner.id });
    const path = '/owners/' + owner.id;
    for (const [field, value] of [['firstName', ' '], ['lastName', null], ['address', ''], ['city', {}], ['telephone', 'a123'], ['telephone', '1234567890123']]) {
      assert.equal((await fetch(path, 'PUT', { ...details, [field]: value })).status, 400);
    }
    assert.deepEqual(await json(path), owner);
    assert.equal((await fetch('/owners/9999', 'PUT', details)).status, 404);
    assert.equal((await fetch(path, 'PUT', { ...details, city: 'New York' })).status, 204);
    assert.equal((await json(path)).city, 'New York');

    const input = { name: 'Maple', birthDate: '2024-02-29T00:00:00.000Z', typeId: '5', id: 0 };
    assert.equal((await fetch('/owners/999/pets', 'POST', input)).status, 404);
    assert.equal((await fetch(path + '/pets', 'POST', { ...input, typeId: 99 })).status, 500);
    assert.equal((await fetch(path + '/pets', 'POST', { ...input, birthDate: 'bad' })).status, 400);
    const pet = await json(path + '/pets', 'POST', input, 201);
    assert.ok(pet.id > 13);
    assert.deepEqual(pet, { id: pet.id, name: 'Maple', birthDate: '2024-02-29', type: { id: 5, name: 'bird' } });
    assert.deepEqual((await json(path)).pets, [pet]);
    const edit = { id: pet.id, name: 'Cedar', birthDate: null, typeId: 99 };
    const update = await fetch('/owners/other/pets/2', 'PUT', edit);
    assert.equal(update.status, 204);
    assert.equal(await update.text(), '');
    assert.deepEqual(await json(path + '/pets/' + pet.id), { ...pet, name: 'Cedar', birthDate: null, owner: 'Kay Stone' });
    assert.equal((await fetch(path + '/pets/' + pet.id, 'PUT', { ...edit, id: 9999 })).status, 404);
    assert.equal((await json('/owners/2/pets/2')).name, 'Basil');
  });

  test(profile + ' visits support list, batch lookup, validation and persisted writes', async t => {
    const { json, fetch } = await clinical(t, 'visits', profile);
    const path = '/owners/6/pets/7/visits';
    const visits = await json(path);
    assert.deepEqual(visits.map(v => v.id), [1, 4]);
    assert.deepEqual(visits[0], { id: 1, petId: 7, description: 'rabies shot', date: profile === 'mysql' ? '2010-03-04' : '2013-01-01' });
    const batch = await json('/pets/visits?petId=8,7,8');
    assert.deepEqual(batch.items.map(v => [v.id, v.petId]), [[1, 7], [2, 8], [3, 8], [4, 7]]);
    assert.deepEqual(await json('/pets/visits?petId=7&petId=8'), batch);
    assert.deepEqual(await json('/pets/visits?petId=99'), { items: [] });
    assert.deepEqual(await json('/pets/visits?petId='), { items: [] });
    assert.deepEqual(await json('/owners/999/pets/99/visits'), []);
    for (const url of ['/pets/visits', '/pets/visits?petId=1,x', '/owners/6/pets/0/visits']) {
      assert.equal((await fetch(url)).status, 400);
    }
    assert.equal((await fetch(path, 'POST', { description: 'x'.repeat(8193) })).status, 400);
    assert.equal((await fetch(path, 'POST', { date: 'invalid' })).status, 400);
    const visit = await json(path, 'POST', { petId: 88, date: '2024-01-16', description: 'checkup' }, 201);
    assert.ok(visit.id > 4);
    assert.deepEqual(visit, { id: visit.id, petId: 7, date: '2024-01-16', description: 'checkup' });
    assert.deepEqual((await json(path)).at(-1), visit);
    const merged = await json(path, 'POST', { ...visit, description: 'booster' }, 201);
    assert.deepEqual(merged, { ...visit, description: 'booster' });
    assert.deepEqual((await json('/pets/visits?petId=7')).items.at(-1), merged);
    const next = await json(path, 'POST', {}, 201);
    assert.equal(next.description, null);
    assert.equal(next.date, new Date().toISOString().slice(0, 10));
    assert.equal((await fetch('/owners/5/pets/500000/visits', 'POST', {})).status, profile === 'mysql' ? 500 : 201);
  });

  test(profile + ' vets preserve specialty order and counts and reload after expiry', async t => {
    const previous = process.env.VETS_CACHE_TTL_SECONDS;
    process.env.VETS_CACHE_TTL_SECONDS = '30';
    t.after(() => {
      if (previous === undefined) delete process.env.VETS_CACHE_TTL_SECONDS;
      else process.env.VETS_CACHE_TTL_SECONDS = previous;
    });
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const { db, json, fetch } = await clinical(t, 'vets', profile);
    const vets = await json('/vets');
    assert.equal(vets.length, 6);
    assert.deepEqual(vets[0], { id: 1, firstName: 'James', lastName: 'Carter', specialties: [], nrOfSpecialties: 0 });
    assert.deepEqual(vets[2], {
      id: 3, firstName: 'Linda', lastName: 'Douglas',
      specialties: [{ id: 3, name: 'dentistry' }, { id: 2, name: 'surgery' }], nrOfSpecialties: 2,
    });
    await db.execute('UPDATE vets SET last_name = ? WHERE id = ?', ['Banks', 1]);
    assert.equal((await json('/vets'))[0].lastName, 'Carter');
    now += 30000;
    assert.equal((await json('/vets'))[0].lastName, 'Banks');
    assert.deepEqual(await json('/actuator/health'), { status: 'UP', service: 'vets' });
    t.mock.method(db, 'query', async () => { throw new Error('Database offline'); });
    assert.equal((await fetch('/actuator/health')).status, 503);
    now += 30000;
    assert.equal((await fetch('/vets')).status, 500);
    db.query.mock.restore();
    assert.equal((await json('/vets'))[0].lastName, 'Banks');
  });
}

test('vets cache respects profile and rejects invalid TTL', () => {
  assert.equal(cacheDuration({ NODE_ENV: 'test' }), 0);
  assert.ok(cacheDuration({ NODE_ENV: 'production' }) > 0);
  assert.equal(cacheDuration({ VETS_CACHE_TTL_SECONDS: '0' }), 0);
  for (const value of ['abc', '-1', 'Infinity', '']) {
    assert.throws(() => cacheDuration({ VETS_CACHE_TTL_SECONDS: value }), /VETS_CACHE_TTL_SECONDS/);
  }
});
