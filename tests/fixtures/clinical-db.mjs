import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const services = ['customers', 'visits', 'vets'];
const profiles = ['hsqldb', 'mysql'];

function script(service, profile, name) {
  return readFileSync(new URL(`../../data/clinical/${service}/${profile}/${name}.sql`, import.meta.url), 'utf8');
}

// SQLite is only the isolated test engine. Derive its tables, keys, lengths
// and records from the selected profile, including its distinct visit dates.
function fixtureSchema(source, db) {
  const keys = new Map();
  for (const [, table, key] of source.matchAll(/ALTER TABLE (\w+) ADD CONSTRAINT \w+ (FOREIGN KEY [^;]+);/g)) {
    if (!keys.has(table)) keys.set(table, []);
    keys.get(table).push(key);
  }
  for (const [, table, body] of source.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(\w+) \(([\s\S]+?)\n\)(?: engine=InnoDB)?;/g)) {
    const definitions = body.trim().split(/,\s*\n/).map(column => column.trim())
      .filter(column => !column.startsWith('INDEX('))
      .map(column => column
        .replace(/INT\(4\) UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY|INTEGER IDENTITY PRIMARY KEY/, 'INTEGER PRIMARY KEY AUTOINCREMENT')
        .replace(/INT\(4\) UNSIGNED/g, 'INTEGER')
        .replace(/^(\w+)\s+VARCHAR\((\d+)\)/, '$1 TEXT CHECK(length($1) <= $2)'));
    definitions.push(...keys.get(table) ?? []);
    db.exec(`CREATE TABLE ${table} (${definitions.join(', ')})`);
  }
}

function seededDatabase(service, profile) {
  if (!profiles.includes(profile) || !services.includes(service)) throw new Error('Unknown clinical fixture');
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  // The MySQL source uses one petclinic database and a visits-to-pets FK.
  for (const module of profile === 'mysql' ? services : [service]) {
    fixtureSchema(script(module, profile, 'schema'), db);
    db.exec(script(module, profile, 'data').replaceAll('INSERT IGNORE INTO', 'INSERT OR IGNORE INTO'));
  }
  return db;
}

function handle(db, release) {
  let closed = false;
  const prepare = sql => {
    if (closed) throw new Error('Clinical fixture is closed');
    return db.prepare(sql);
  };
  return {
    async query(sql, params = []) {
      return prepare(sql).all(...params).map(row => Object.fromEntries(
        Object.entries(row).map(([name, value]) => [name.toLowerCase(), value]),
      ));
    },
    async execute(sql, params = []) {
      const result = prepare(sql).run(...params);
      return {
        affectedRows: result.changes,
        insertId: /^\s*INSERT\b/i.test(sql) ? Number(result.lastInsertRowid) : 0,
      };
    },
    async close() {
      if (!closed) release();
      closed = true;
    },
  };
}

export function fixtureDatabase(service, profile = 'hsqldb') {
  const db = seededDatabase(service, profile);
  return handle(db, () => db.close());
}

export function fixtureDatabases(profile = 'hsqldb') {
  if (profile !== 'mysql') {
    return Object.fromEntries(services.map(service => [service, fixtureDatabase(service, profile)]));
  }
  const db = seededDatabase('customers', profile);
  let connections = services.length;
  const release = () => { if (--connections === 0) db.close(); };
  return Object.fromEntries(services.map(service => [service, handle(db, release)]));
}
