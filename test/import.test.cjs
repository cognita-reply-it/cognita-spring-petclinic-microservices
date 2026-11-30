const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { importClinical, initializeSimulation } = require('../scripts/import-clinical.cjs');
const source = require('../fixtures/clinical.json');

test('clinical import reconciles complete snapshots and rolls back conflicting data', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await initializeSimulation(db);
  await db.query("INSERT INTO customers.types (id,name) VALUES (1,'cat')");
  await db.query('ALTER SEQUENCE customers.owners_id_seq RESTART WITH 100');

  const orphan = structuredClone(source);
  orphan.visits[0].pet_id = 5000;
  await assert.rejects(importClinical(db, orphan), /Unmatched visits\.visits\.pet_id/);
  assert.deepEqual((await db.query('SELECT id, name FROM customers.types')).rows, [{ id: 1, name: 'cat' }]);
  assert.deepEqual((await db.query('SELECT * FROM customers.owners')).rows, []);

  const exhausted = structuredClone(source);
  exhausted.visits[0].id = 2147483647;
  await assert.rejects(importClinical(db, exhausted), /No generated integer ID available/);
  const state = await db.query('SELECT last_value::int, is_called FROM customers.types_id_seq');
  assert.deepEqual(state.rows, [{ last_value: 1, is_called: false }]);
  assert.deepEqual((await db.query('SELECT * FROM visits.visits')).rows, []);

  const imported = await importClinical(db, source);
  for (const [table, result] of Object.entries(imported.tables)) {
    const expected = source[table.split('.')[1]].length;
    assert.equal(result.sourceCount, expected);
    assert.equal(result.targetCount, expected);
    assert.equal(result.inserted, expected - (table === 'customers.types' ? 1 : 0));
    assert.equal(result.sourceSha256, result.targetSha256);
  }
  for (const result of Object.values(imported.references)) assert.deepEqual(result, { matched: 2, total: 2 });
  assert.deepEqual(imported.tables['customers.pets'].dates.birth_date,
    { present: 1, missing: 1, earliest: '2020-02-29', latest: '2020-02-29' });
  assert.deepEqual(imported.tables['visits.visits'].dates.visit_date,
    { present: 2, missing: 0, earliest: '2024-02-29', latest: '2024-05-31' });
  assert.deepEqual(imported.identities['customers.owners'], { maxId: 11, nextId: 100 });
  assert.deepEqual(imported.identities['visits.visits'], { maxId: 19, nextId: 20 });
  const joined = await db.query(`
    SELECT o.telephone, v.id, to_char(p.birth_date,'YYYY-MM-DD') AS born,
           to_char(v.visit_date,'YYYY-MM-DD') AS seen
    FROM visits.visits v JOIN customers.pets p ON v.pet_id = p.id
    JOIN customers.owners o ON p.owner_id = o.id WHERE v.id = 5`);
  assert.deepEqual(joined.rows, [{ telephone: '000000001', id: 5, born: '2020-02-29', seen: '2024-02-29' }]);

  const reversed = Object.fromEntries(Object.entries(source).map(([name, rows]) => [name, [...rows].reverse()]));
  const repeat = await importClinical(db, reversed);
  for (const [table, result] of Object.entries(repeat.tables)) {
    assert.equal(result.inserted, 0);
    assert.equal(result.targetSha256, imported.tables[table].sourceSha256);
  }
  assert.deepEqual(repeat.identities, imported.identities);

  const modified = structuredClone(source);
  modified.owners[0].city = 'Changed';
  await assert.rejects(importClinical(db, modified), /conflict on 4 in column city/);
  const fewer = { ...source, owners: source.owners.slice(0, 1) };
  await assert.rejects(importClinical(db, fewer), /count mismatch/);
  assert.deepEqual((await db.query('SELECT id,city FROM customers.owners ORDER BY id')).rows,
    [{ id: 4, city: 'Example' }, { id: 11, city: 'Example' }]);

  const duplicate = { ...source, vet_specialties: [...source.vet_specialties, source.vet_specialties[0]] };
  await assert.rejects(importClinical(db, duplicate), /Duplicate key in vet_specialties/);
  const badDate = structuredClone(source);
  badDate.visits[0].visit_date = '2023-02-29';
  await assert.rejects(importClinical(db, badDate), /Invalid visits\[0\].visit_date/);

  const next = await db.query('INSERT INTO visits.visits (pet_id) VALUES (14) RETURNING id');
  assert.deepEqual(next.rows, [{ id: 20 }]);
  const nextOwner = await db.query('INSERT INTO customers.owners DEFAULT VALUES RETURNING id');
  assert.deepEqual(nextOwner.rows, [{ id: 100 }]);
});
