import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { mysqlConnectionOptions, openDatabase } from '../server/data/database.mjs';
import { fixtureDatabase, fixtureDatabases } from './fixtures/clinical-db.mjs';

// The transport peer runs as a child of Node. Give this one test explicit
// stdio descriptors on proc-less workers where Node cannot reopen /dev/fd.
test.beforeEach(t => {
  if (!t.name.startsWith('HSQLDB adapter exchanges')) return;
  const previous = process.env.NODE_OPTIONS;
  const bootstrap = new URL('./fixtures/clinical-peer-stdio.mjs', import.meta.url).href;
  process.env.NODE_OPTIONS = [previous, '--import=' + bootstrap].filter(Boolean).join(' ');
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previous;
  });
});

for (const profile of ['hsqldb', 'mysql']) {
  test(`${profile} source fixtures preserve clinical records, IDs and relationships`, async t => {
    const { customers, visits, vets } = fixtureDatabases(profile);
    t.after(() => Promise.all([customers.close(), visits.close(), vets.close()]));
    for (const [db, table, count, last] of [
      [customers, 'owners', 10, 10], [customers, 'pets', 13, 13],
      [customers, 'types', 6, 6], [visits, 'visits', 4, 4], [vets, 'vets', 6, 6],
      [vets, 'specialties', 3, 3],
    ]) {
      assert.deepEqual(await db.query(`SELECT COUNT(*) AS n, MIN(id) AS first, MAX(id) AS last FROM ${table}`),
        [{ n: count, first: 1, last }]);
    }
    assert.deepEqual(await customers.query(
      'SELECT p.id, p.name, p.birth_date, t.name AS type FROM owners o JOIN pets p ON p.owner_id=o.id JOIN types t ON t.id=p.type_id WHERE o.id=?', [1]),
      [{ id: 1, name: 'Leo', birth_date: profile === 'mysql' ? '2000-09-07' : '2010-09-07', type: 'cat' }]);
    assert.deepEqual(await visits.query('SELECT id, visit_date, description FROM visits WHERE pet_id=? ORDER BY id', [7]), [
      { id: 1, visit_date: profile === 'mysql' ? '2010-03-04' : '2013-01-01', description: 'rabies shot' },
      { id: 4, visit_date: profile === 'mysql' ? '2008-09-04' : '2013-01-04', description: 'spayed' },
    ]);
    assert.deepEqual(await vets.query(
      'SELECT vs.vet_id, s.name FROM vet_specialties vs JOIN specialties s ON s.id=vs.specialty_id ORDER BY vs.vet_id, s.name'), [
      { vet_id: 2, name: 'radiology' }, { vet_id: 3, name: 'dentistry' }, { vet_id: 3, name: 'surgery' },
      { vet_id: 4, name: 'surgery' }, { vet_id: 5, name: 'radiology' },
    ]);
  });

  test(`${profile} fixtures preserve writes, existing keys and constraint failures`, async t => {
    const { customers, visits, vets } = fixtureDatabases(profile);
    t.after(() => Promise.all([customers.close(), visits.close(), vets.close()]));
    const owner = await customers.execute('INSERT INTO owners (first_name,last_name) VALUES (?,?)', ['Maya', "O'Neill"]);
    assert.deepEqual(owner, { affectedRows: 1, insertId: 11 });
    const insertPet = 'INSERT INTO pets (name,birth_date,type_id,owner_id) VALUES (?,?,?,?)';
    await assert.rejects(customers.execute(insertPet, ['Invalid', null, 999, 11]), /FOREIGN KEY/i);
    await assert.rejects(customers.execute(insertPet, ['Invalid', null, 2, 999]), /FOREIGN KEY/i);
    const pet = await customers.execute(insertPet, ['Echo', '2020-05-01', 2, owner.insertId]);
    assert.deepEqual(pet, { affectedRows: 1, insertId: 14 });
    const visit = await visits.execute('INSERT INTO visits (pet_id,visit_date,description) VALUES (?,?,?)',
      [pet.insertId, '2026-07-01', 'checkup']);
    assert.deepEqual(visit, { affectedRows: 1, insertId: 5 });
    assert.deepEqual(await visits.query('SELECT pet_id,description FROM visits WHERE id=?', [visit.insertId]),
      [{ pet_id: 14, description: 'checkup' }]);
    assert.deepEqual(await customers.execute('UPDATE owners SET city=? WHERE id=?', ['Vienna', owner.insertId]),
      { affectedRows: 1, insertId: 0 });
    assert.deepEqual(await customers.query('SELECT city FROM owners WHERE id=?', [owner.insertId]), [{ city: 'Vienna' }]);
    assert.deepEqual(await customers.query('SELECT id FROM owners WHERE id=?', [999]), []);
    const orphan = visits.execute('INSERT INTO visits (pet_id) VALUES (?)', [999]);
    if (profile === 'mysql') await assert.rejects(orphan, /FOREIGN KEY/i);
    else assert.equal((await orphan).affectedRows, 1);
    await assert.rejects(visits.execute('INSERT INTO visits (pet_id) VALUES (?)', [null]), /NOT NULL/i);
    await assert.rejects(vets.execute('INSERT INTO vet_specialties VALUES (?,?)', [5, 999]), /FOREIGN KEY/i);
    if (profile === 'mysql') {
      await assert.rejects(vets.execute('INSERT INTO vet_specialties VALUES (?,?)', [2, 1]), /UNIQUE/i);
    }
  });
}

test('existing datasource is required and unsupported or create-on-open profiles fail closed', async () => {
  for (const url of [undefined, 'sqlite:petclinic.db', 'mysql://localhost', 'jdbc:hsqldb:mem:demo',
    'jdbc:hsqldb:file:missing;ifexists=false']) {
    assert.throws(() => openDatabase('customers', { CUSTOMERS_DATABASE_URL: url }));
  }
  assert.throws(() => openDatabase('unknown', {}));
  assert.throws(() => fixtureDatabase('customers', 'unknown'));
  // Constructing and closing either adapter requires no schema initialization.
  await openDatabase('visits', { VISITS_DATABASE_URL: 'jdbc:mysql://localhost/petclinic' }).close();
  await openDatabase('vets', { VETS_DATABASE_URL: 'jdbc:hsqldb:file:vets' }).close();
});

test('MySQL adapter uses prepared SQL, date strings and driver results without startup writes', async t => {
  const calls = [];
  const records = fixtureDatabase('customers', 'mysql');
  let ended = false;
  const pool = {
    async execute(sql, params) {
      calls.push([sql, params]);
      const result = sql.startsWith('SELECT')
        ? (await records.query(sql, params)).map(row => ({ ID: row.id, BIRTH_DATE: row.birth_date }))
        : await records.execute(sql, params);
      return [result, []];
    },
    async end() { ended = true; await records.close(); },
  };
  t.mock.method(mysql, 'createPool', options => {
    assert.equal(options.user, 'clinic');
    assert.equal(options.password, 'local-test');
    assert.equal(options.dateStrings, true);
    assert.equal(options.multipleStatements, false);
    return pool;
  });
  const db = openDatabase('customers', {
    CUSTOMERS_DATABASE_URL: 'jdbc:mysql://localhost/petclinic',
    CUSTOMERS_DATABASE_USER: 'clinic', CUSTOMERS_DATABASE_PASSWORD: 'local-test',
  });
  assert.equal(calls.length, 0);
  const select = 'SELECT id,birth_date FROM pets WHERE id=?';
  assert.deepEqual(await db.query(select, [1]), [{ id: 1, birth_date: '2000-09-07' }]);
  assert.deepEqual(calls[0], [select, [1]]);
  const insert = 'INSERT INTO pets (name,type_id,owner_id) VALUES (?,?,?)';
  assert.deepEqual(await db.execute(insert, ["O'Malley", 1, 1]), { affectedRows: 1, insertId: 14 });
  await assert.rejects(db.execute(insert, [null, 999, 999]), /FOREIGN KEY/i);
  await db.close();
  assert.ok(ended);
});

test('HSQLDB adapter exchanges prepared values, rows, generated keys and SQL errors with its transport peer', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jdbc-transport-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  await symlink(fileURLToPath(new URL('./fixtures/clinical-jdbc-process.mjs', import.meta.url)), join(dir, 'java'));
  const previousLog = process.env.TEST_JDBC_REQUEST_LOG;
  const log = join(dir, 'requests');
  process.env.TEST_JDBC_REQUEST_LOG = log;
  t.after(() => {
    if (previousLog === undefined) delete process.env.TEST_JDBC_REQUEST_LOG;
    else process.env.TEST_JDBC_REQUEST_LOG = previousLog;
  });
  const previous = process.env.PATH;
  process.env.PATH = dir + ':' + previous;
  t.after(() => { process.env.PATH = previous; });
  const db = openDatabase('customers', { CUSTOMERS_DATABASE_URL: 'jdbc:hsqldb:file:sandbox' });
  t.after(() => db.close());
  const select = 'SELECT id, first_name, city FROM owners WHERE id=?';
  const [write, read] = await Promise.all([
    db.execute('INSERT INTO owners (first_name) VALUES (?)', ['Renée\tL.']), db.query(select, [11]),
  ]);
  assert.deepEqual(write, { affectedRows: 1, insertId: 11 });
  assert.deepEqual(read, [{ id: 11, first_name: 'Renée\tL.', city: null }]);
  await assert.rejects(db.execute('INSERT INTO visits (pet_id) VALUES (?)', [null]), { code: '23502' });
  assert.deepEqual(await db.query(select, [11]), read);
  await assert.rejects(db.execute('UPDATE owners SET city=? WHERE id=?', ['Vienna', 11]), { code: '08006' });
  assert.deepEqual(await db.query(select, [11]), read);
  assert.equal(await readFile(log, 'utf8'), 'connect\nwrite\nconnect\n');
  await db.close();
  await assert.rejects(db.query(select, [11]), /closed/);
});

test('MySQL DSN and environment precedence is preserved without a driver URI reparse', async t => {
  const pools = [];
  t.mock.method(mysql, 'createPool', options => {
    pools.push(options);
    return { async end() {} };
  });
  for (const scheme of ['mysql', 'jdbc:mysql']) {
    await openDatabase('vets', {
      VETS_DATABASE_URL: scheme + '://first:secret@[::1]:3307/pet%20clinic?user=second&password=also-secret&multipleStatements=true&dateStrings=false',
      VETS_DATABASE_USER: '', VETS_DATABASE_PASSWORD: '',
    }).close();
    assert.deepEqual(pools.at(-1), {
      host: '::1', database: 'pet clinic', port: 3307, user: '', password: '',
      multipleStatements: false, dateStrings: true,
    });
  }
  assert.equal(mysqlConnectionOptions(new URL('mysql://test@[::1]:3306')).host, '::1');
  await openDatabase('vets', {
    VETS_DATABASE_URL: 'mysql://first:other@example.org/db?user=u&password=a%26b&serverTimezone=UTC&connectTimeout=1234',
  }).close();
  assert.equal(pools.at(-1).user, 'u');
  assert.equal(pools.at(-1).password, 'a&b');
  assert.equal(pools.at(-1).timezone, 'Z');
  assert.equal(pools.at(-1).connectTimeout, 1234);
});

test('native and JDBC URL TLS settings enforce certificate and hostname checks before connecting', async t => {
  const pools = [];
  t.mock.method(mysql, 'createPool', options => {
    pools.push(options);
    return { async end() {} };
  });
  const open = url => openDatabase('visits', { VISITS_DATABASE_URL: url });
  for (const option of ['sslMode=VERIFY_IDENTITY', 'useSSL=true', 'ssl=true']) {
    await open('jdbc:mysql://clinic.example/db?' + option).close();
    assert.deepEqual(pools.at(-1).ssl, { rejectUnauthorized: true, verifyIdentity: true });
  }
  for (const option of ['sslMode=DISABLED', 'useSSL=false', 'ssl=false']) {
    await open('mysql://127.0.0.1/db?' + option).close();
    assert.equal(pools.at(-1).ssl, undefined);
  }
  const created = pools.length;
  for (const [url, expected] of [
    ['mysql://[::1]/db?sslMode=VERIFY_IDENTITY', /DNS hostname/],
    ['jdbc:mysql://clinic/db?sslMode=VERIFY_CA', /Unsupported MySQL sslMode/],
    ['jdbc:mysql://clinic/db?useSSL=sometimes', /Unsupported MySQL useSSL/],
    ['jdbc:mysql://clinic/db?sslMode=DISABLED&useSSL=true', /Duplicate MySQL/],
    ['jdbc:mysql://clinic/db?verifyServerCertificate=false', /Unsupported MySQL URL option/],
    ['jdbc:mysql://clinic/db?trustCertificateKeyStoreUrl=file%3Ax', /Unsupported MySQL URL option/],
    ['mysql://clinic/db?user=a&user=b', /Duplicate MySQL/],
  ]) assert.throws(() => open(url), expected);
  assert.equal(pools.length, created);
});
