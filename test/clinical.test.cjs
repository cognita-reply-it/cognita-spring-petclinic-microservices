const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { after, before, test } = require('node:test');
require('reflect-metadata');
const { Global, Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { FastifyAdapter } = require('@nestjs/platform-fastify');
const { PGlite } = require('@electric-sql/pglite');
const { CustomersModule } = require('../dist/services/customers/module.js');
const { VisitsModule } = require('../dist/services/visits/module.js');

let db;
before(async () => {
  db = new PGlite();
  for (const schema of ['customers', 'visits']) {
    await db.exec(await readFile(path.join(__dirname, '../db', schema + '.sql'), 'utf8'));
  }
});
after(() => db?.close());

async function fixture(t) {
  await db.exec(`
    TRUNCATE customers.pets, customers.types, customers.owners, visits.visits RESTART IDENTITY;
    INSERT INTO customers.types (name) VALUES ('dog'), ('cat');
  `);
  class DatabaseModule {}
  Global()(DatabaseModule);
  Module({ providers: [{ provide: 'DB', useValue: { query: (sql, values) => db.query(sql, values) } }],
    exports: ['DB'] })(DatabaseModule);
  class AppModule {}
  Module({ imports: [DatabaseModule, CustomersModule, VisitsModule] })(AppModule);
  const app = await NestFactory.create(AppModule, new FastifyAdapter(), { logger: false, abortOnError: false });
  t.after(() => app.close());
  await app.init();
  return {
    db,
    request: (method, url, payload) => app.inject({ method, url, payload }),
  };
}

const owner = { firstName: 'Test', lastName: 'Owner', address: '1 Test St', city: 'Testville', telephone: '001234567890' };
const dog = { name: 'Zeus', birthDate: '2020-02-29', typeId: 1 };

test('owners and pets preserve field shapes, ordering, identifiers and write statuses', async t => {
  const { request } = await fixture(t);
  assert.deepEqual((await request('GET', '/owners')).json(), []);
  assert.deepEqual((await request('GET', '/petTypes')).json(), [{ id: 2, name: 'cat' }, { id: 1, name: 'dog' }]);
  const created = await request('POST', '/owners', { ...owner, id: 17 });
  assert.equal(created.statusCode, 201);
  assert.deepEqual(created.json(), { ...owner, id: 1, pets: [] });
  const createdPet = await request('POST', '/owners/1/pets', dog);
  assert.equal(createdPet.statusCode, 201);
  assert.deepEqual(createdPet.json(), { id: 1, name: dog.name, birthDate: dog.birthDate, type: { id: 1, name: 'dog' } });
  assert.deepEqual((await request('GET', '/owners/placeholder/pets/1')).json(),
    { ...createdPet.json(), owner: 'Test Owner' });
  const secondPet = await request('POST', '/owners/1/pets', { name: 'abby', typeId: 2 });
  assert.equal(secondPet.statusCode, 201);
  const listed = (await request('GET', '/owners')).json();
  assert.deepEqual(listed, [{ id: 1, ...owner, pets: [secondPet.json(), createdPet.json()] }]);
  assert.deepEqual((await request('GET', '/owners/1')).json(), listed[0]);

  const updated = await request('PUT', '/owners/1', { ...owner, lastName: 'Changed' });
  assert.equal(updated.statusCode, 204);
  assert.equal(updated.body, '');
  // Spring's edit form uses the body ID for updates and ignores the wildcard owner.
  const edited = await request('PUT', '/owners/any/pets/2', { ...dog, id: 1, name: 'Rex', typeId: 2 });
  assert.equal(edited.statusCode, 204);
  assert.deepEqual((await request('GET', '/owners/any/pets/1')).json(), {
    id: 1, name: 'Rex', birthDate: dog.birthDate, type: { id: 2, name: 'cat' }, owner: 'Test Changed',
  });
});

test('owner and pet errors do not persist invalid entities', async t => {
  const { db, request } = await fixture(t);
  const missing = await request('GET', '/owners/1');
  assert.equal(missing.statusCode, 200);
  assert.equal(missing.json(), null);
  for (const changes of [{ address: ' ' }, { firstName: null }, { telephone: '1-23' }, { telephone: '1234567890123' }]) {
    assert.equal((await request('POST', '/owners', { ...owner, ...changes })).statusCode, 400);
  }
  assert.equal((await request('PUT', '/owners/1', owner)).statusCode, 404);
  assert.equal((await request('POST', '/owners/1/pets', dog)).statusCode, 404);
  assert.equal((await request('POST', '/owners', owner)).statusCode, 201);
  assert.equal((await request('POST', '/owners/1/pets', { ...dog, birthDate: '2021-02-29' })).statusCode, 400);
  assert.equal((await request('POST', '/owners/1/pets', { ...dog, typeId: 99 })).statusCode, 400);
  assert.equal((await request('GET', '/owners/any/pets/99')).statusCode, 404);
  assert.equal((await request('PUT', '/owners/any/pets/99', { ...dog, id: 99 })).statusCode, 404);
  assert.deepEqual((await request('GET', '/owners/1')).json().pets, []);
  await assert.rejects(db.query('INSERT INTO customers.pets (owner_id,type_id) VALUES (99,1)'), { code: '23503' });
  await assert.rejects(db.query('INSERT INTO customers.pets (owner_id,type_id) VALUES (1,99)'), { code: '23503' });
});

test('visits confirm the path pet and preserve dates, limits and batch envelopes', async t => {
  const { request } = await fixture(t);
  await request('POST', '/owners', owner);
  await request('POST', '/owners/1/pets', dog);
  await request('POST', '/owners/1/pets', { ...dog, name: 'Basil' });
  const fetchMock = t.mock.method(globalThis, 'fetch', async url => {
    const result = await request('GET', new URL(url).pathname);
    return new Response(result.body, { status: result.statusCode });
  });
  const visitPath = id => '/owners/_/pets/' + id + '/visits';
  const first = { date: '2008-09-04', description: 'Follow-up' };
  const response = await request('POST', visitPath(1), { ...first, petId: 2 });
  assert.equal(response.statusCode, 201);
  assert.deepEqual(response.json(), { id: 1, petId: 1, ...first });
  const second = await request('POST', visitPath(2), { description: 'x'.repeat(8192) });
  assert.equal(second.statusCode, 201);
  assert.match(second.json().date, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual((await request('GET', visitPath(1))).json(), [response.json()]);
  for (const query of ['petId=2,1', 'petId=1&petId=2']) {
    assert.deepEqual((await request('GET', '/pets/visits?' + query)).json(), { items: [response.json(), second.json()] });
  }
  assert.deepEqual((await request('GET', '/pets/visits?petId=42')).json(), { items: [] });
  assert.deepEqual((await request('GET', visitPath(42))).json(), []);
  for (const invalid of ['/pets/visits', '/pets/visits?petId=a', visitPath(0)]) {
    assert.equal((await request('GET', invalid)).statusCode, 400);
  }
  assert.equal((await request('POST', visitPath(1), { description: 'x'.repeat(8193) })).statusCode, 400);
  assert.equal((await request('POST', visitPath(1), { date: '2024-13-10' })).statusCode, 400);
  assert.equal((await request('POST', visitPath(42), first)).statusCode, 404);
  for (const upstream of [
    () => new Response('Unavailable', { status: 503 }),
    () => new Response('invalid JSON'),
    () => Response.json({ id: 2 }),
  ]) {
    fetchMock.mock.mockImplementation(upstream);
    assert.equal((await request('POST', visitPath(1), first)).statusCode, 502);
  }
  fetchMock.mock.mockImplementation(async () => { throw new Error('offline'); });
  assert.equal((await request('POST', visitPath(1), first)).statusCode, 503);
  assert.deepEqual((await request('GET', '/pets/visits?petId=1,2,42')).json(), { items: [response.json(), second.json()] });
});
