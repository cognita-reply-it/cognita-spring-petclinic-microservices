const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { after, before, test } = require('node:test');
require('reflect-metadata');
const { Global, Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { FastifyAdapter } = require('@nestjs/platform-fastify');
const { PGlite } = require('@electric-sql/pglite');
const { VetsModule } = require('../dist/services/vets/module.js');

let db;
before(async () => {
  db = new PGlite();
  await db.exec(await readFile(path.join(__dirname, '../db/vets.sql'), 'utf8'));
});
after(() => db?.close());

async function fixture(t, profile) {
  await db.exec('TRUNCATE vets.vet_specialties, vets.specialties, vets.vets RESTART IDENTITY');

  class DatabaseModule {}
  Global()(DatabaseModule);
  Module({
    providers: [{ provide: 'DB', useValue: { query: (sql, params) => db.query(sql, params) } }],
    exports: ['DB'],
  })(DatabaseModule);
  class AppModule {}
  Module({ imports: [DatabaseModule, VetsModule] })(AppModule);

  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = profile;
  let app;
  try {
    app = await NestFactory.create(AppModule, new FastifyAdapter(), { logger: false, abortOnError: false });
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
  t.after(() => app.close());
  await app.init();
  async function list() {
    const response = await app.inject({ method: 'GET', url: '/vets' });
    assert.equal(response.statusCode, 200);
    return response.json();
  }
  return { db, list };
}

test('lists all vets with sorted specialties, retaining vets without links', async t => {
  const { db, list } = await fixture(t, 'test');
  assert.deepEqual(await list(), []);
  await db.exec(`
    INSERT INTO vets.vets (first_name, last_name) VALUES ('Test', 'One'), ('Test', 'Two');
    INSERT INTO vets.specialties (name) VALUES ('Surgery'), ('dentistry');
    INSERT INTO vets.vet_specialties VALUES (2, 1), (2, 2);
  `);
  assert.deepEqual(await list(), [
    { id: 1, firstName: 'Test', lastName: 'One', specialties: [], nrOfSpecialties: 0 },
    { id: 2, firstName: 'Test', lastName: 'Two',
      specialties: [{ id: 2, name: 'dentistry' }, { id: 1, name: 'Surgery' }], nrOfSpecialties: 2 },
  ]);
  await assert.rejects(db.query('INSERT INTO vets.vet_specialties VALUES (2, 1)'), { code: '23505' });
  await assert.rejects(db.query('INSERT INTO vets.vet_specialties VALUES (2, 3)'), { code: '23503' });
  await assert.rejects(db.query('INSERT INTO vets.vet_specialties VALUES (3, 1)'), { code: '23503' });
});

test('production cache serves a snapshot until it expires', async t => {
  const { db, list } = await fixture(t, 'production');
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  assert.deepEqual(await list(), []);
  await db.query("INSERT INTO vets.vets (first_name, last_name) VALUES ('Test', 'Three')");
  assert.deepEqual(await list(), []);
  now += 60_001;
  assert.deepEqual(await list(), [
    { id: 1, firstName: 'Test', lastName: 'Three', specialties: [], nrOfSpecialties: 0 },
  ]);
});
