// Run explicitly with "hsqldb" or "mysql". This test owns every database it
// creates, uses only disposable local storage and never takes an application DSN.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import mysql from 'mysql2/promise';
import { mysqlConnectionOptions, openDatabase } from '../server/data/database.mjs';

const services = ['customers', 'visits', 'vets'];
const profile = process.argv[2];
if (!['hsqldb', 'mysql'].includes(profile)) throw new Error('Specify hsqldb or mysql');
const asset = (service, name) => readFile(
  new URL(`../data/clinical/${service}/${profile}/${name}.sql`, import.meta.url), 'utf8',
);

async function mysqlFixture() {
  const uri = new URL(process.env.PETCLINIC_TEST_MYSQL_URL);
  if (uri.protocol !== 'mysql:' || !['localhost', '127.0.0.1', '[::1]'].includes(uri.hostname)
      || uri.pathname.replace(/^\//, '') || uri.search || uri.hash) {
    throw new Error('PETCLINIC_TEST_MYSQL_URL must point to a local test server with no database or options');
  }
  const admin = await mysql.createConnection(mysqlConnectionOptions(uri));
  const schema = 'petclinic_test_' + randomUUID().replaceAll('-', '');
  try {
    await admin.query('CREATE DATABASE ' + schema);
  } catch (error) {
    await admin.end();
    throw error;
  }
  async function cleanup() {
    try { await admin.query('DROP DATABASE ' + schema); }
    finally { await admin.end(); }
  }
  try {
    await admin.query('USE ' + schema);
    for (const service of services) {
      for (const file of ['schema', 'data']) {
        for (const part of (await asset(service, file)).split(';')) {
          const sql = part.trim();
          if (!sql || sql === 'USE petclinic' || sql === 'CREATE DATABASE IF NOT EXISTS petclinic') continue;
          await admin.query(sql);
        }
      }
    }
    uri.pathname = '/' + schema;
    return { env: Object.fromEntries(services.map(service => [service.toUpperCase() + '_DATABASE_URL', uri.href])), cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

async function hsqlFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'petclinic-hsql-'));
  const cleanup = () => rm(dir, { recursive: true, force: true });
  const jar = process.env.HSQLDB_JAR || '/usr/share/java/hsqldb.jar';
  try {
    const source = join(dir, 'Seed.java');
    await writeFile(source, `
import java.sql.*;
import java.nio.file.*;
class Seed {
  public static void main(String[] args) throws Exception {
    Class.forName("org.hsqldb.jdbc.JDBCDriver");
    try (Connection db = DriverManager.getConnection("jdbc:hsqldb:file:" + args[0] + ";shutdown=true", "SA", "");
         Statement statement = db.createStatement()) {
      for (String sql : Files.readString(Path.of(args[1])).split(";"))
        if (!sql.isBlank()) statement.execute(sql);
    }
  }
}
`);
    const env = { HSQLDB_JAR: jar };
    for (const service of services) {
      const file = join(dir, service);
      const sql = file + '.sql';
      await writeFile(sql, (await asset(service, 'schema')) + '\n' + (await asset(service, 'data')));
      await promisify(execFile)('java', ['--class-path', jar, source, file, sql]);
      env[service.toUpperCase() + '_DATABASE_URL'] = 'jdbc:hsqldb:file:' + file;
    }
    const missing = openDatabase('vets', { HSQLDB_JAR: jar, VETS_DATABASE_URL: 'jdbc:hsqldb:file:' + join(dir, 'missing') });
    try {
      await assert.rejects(missing.query('SELECT id FROM vets'), /open existing/);
      assert.ok(!(await readdir(dir)).some(name => name.startsWith('missing.')));
    } finally { await missing.close(); }
    return { env, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

const fixture = await (profile === 'mysql' ? mysqlFixture() : hsqlFixture());
const connect = () => Object.fromEntries(services.map(service => [service, openDatabase(service, fixture.env)]));
const close = handles => Promise.all(Object.values(handles).map(db => db.close()));
let handles = connect();
try {
  const { customers, visits, vets } = handles;
  assert.deepEqual(await customers.query('SELECT COUNT(*) AS n FROM owners'), [{ n: 10 }]);
  assert.deepEqual(await visits.query('SELECT COUNT(*) AS n FROM visits'), [{ n: 4 }]);
  assert.deepEqual(await vets.query('SELECT COUNT(*) AS n FROM vet_specialties'), [{ n: 5 }]);
  assert.deepEqual(await customers.query('SELECT id,birth_date FROM pets WHERE owner_id=?', [1]),
    [{ id: 1, birth_date: profile === 'mysql' ? '2000-09-07' : '2010-09-07' }]);
  assert.deepEqual(await visits.query('SELECT id,visit_date FROM visits WHERE pet_id=? ORDER BY id', [7]), [
    { id: 1, visit_date: profile === 'mysql' ? '2010-03-04' : '2013-01-01' },
    { id: 4, visit_date: profile === 'mysql' ? '2008-09-04' : '2013-01-04' },
  ]);
  assert.deepEqual(await vets.query('SELECT s.name FROM specialties s JOIN vet_specialties vs ON vs.specialty_id=s.id WHERE vs.vet_id=? ORDER BY s.name', [3]),
    [{ name: 'dentistry' }, { name: 'surgery' }]);
  const owner = await customers.execute('INSERT INTO owners (first_name,last_name) VALUES (?,?)', ['Maya', "O'Neill"]);
  assert.deepEqual(owner, { affectedRows: 1, insertId: 11 });
  const petSql = 'INSERT INTO pets (name,type_id,owner_id,birth_date) VALUES (?,?,?,?)';
  const pet = await customers.execute(petSql, ['Echo', 2, owner.insertId, '2020-05-01']);
  assert.deepEqual(pet, { affectedRows: 1, insertId: 14 });
  const visit = await visits.execute('INSERT INTO visits (pet_id,visit_date,description) VALUES (?,?,?)',
    [pet.insertId, '2026-03-01', 'checkup\t➜\nhealthy']);
  assert.deepEqual(visit, { affectedRows: 1, insertId: 5 });
  await assert.rejects(customers.execute(petSql, ['invalid', 999, 11, null]));
  assert.deepEqual(await customers.execute('UPDATE owners SET city=? WHERE id=?', ['Vienna', owner.insertId]),
    { affectedRows: 1, insertId: 0 });
  assert.deepEqual(await customers.query('SELECT id FROM pets WHERE owner_id=?', [999]), []);
  await close(handles);
  handles = connect();
  assert.deepEqual(await handles.customers.query('SELECT city FROM owners WHERE id=?', [owner.insertId]), [{ city: 'Vienna' }]);
  assert.deepEqual(await handles.visits.query('SELECT pet_id,description FROM visits WHERE id=?', [visit.insertId]),
    [{ pet_id: 14, description: 'checkup\t➜\nhealthy' }]);
  console.log(profile + ' live profile passed counts, relationships, writes, generated keys, integrity failures and reconnect');
} finally {
  try { await close(handles); }
  finally { await fixture.cleanup(); }
}
