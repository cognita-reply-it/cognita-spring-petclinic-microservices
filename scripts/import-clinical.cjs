'use strict';

const { createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');

const int = 'integer';
const tableSpecs = [
  ['customers.types', { id: int, name: 80 }],
  ['customers.owners', { id: int, first_name: 30, last_name: 30, address: 255, city: 80, telephone: 20 }],
  ['customers.pets', { id: int, name: 30, birth_date: 'date', type_id: int, owner_id: int }],
  ['visits.visits', { id: int, pet_id: int, visit_date: 'date', description: 8192 }],
  ['vets.vets', { id: int, first_name: 30, last_name: 30 }],
  ['vets.specialties', { id: int, name: 80 }],
  ['vets.vet_specialties', { vet_id: int, specialty_id: int }],
].map(([table, columns]) => ({
  table, name: table.split('.')[1], columns,
  keys: 'id' in columns ? ['id'] : ['vet_id', 'specialty_id'],
}));

const relations = [
  ['customers.pets', 'type_id', 'customers.types'],
  ['customers.pets', 'owner_id', 'customers.owners'],
  ['visits.visits', 'pet_id', 'customers.pets'],
  ['vets.vet_specialties', 'vet_id', 'vets.vets'],
  ['vets.vet_specialties', 'specialty_id', 'vets.specialties'],
];

function requireShape(object, keys, label) {
  if (!object || typeof object !== 'object' || Array.isArray(object) ||
      Object.keys(object).length !== keys.length || !keys.every(key => Object.hasOwn(object, key))) {
    throw new Error(`${label} must contain exactly ${keys.join(', ')}`);
  }
}

function validateField(value, type) {
  if (type === int) return Number.isInteger(value) && value > 0 && value <= 2147483647;
  if (value === null) return true;
  if (typeof value !== 'string' || value.includes('\0')) return false;
  if (typeof type === 'number') return Array.from(value).length <= type;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function compareKeys(keys, left, right) {
  for (const key of keys) {
    if (left[key] !== right[key]) return left[key] - right[key];
  }
  return 0;
}

function prepareSource(source) {
  requireShape(source, tableSpecs.map(spec => spec.name), 'export');
  const result = {};
  for (const { name, columns, keys } of tableSpecs) {
    const rows = source[name];
    if (!Array.isArray(rows)) throw new Error(`${name} must be an array`);
    for (const [index, row] of rows.entries()) {
      requireShape(row, Object.keys(columns), `${name}[${index}]`);
      for (const [key, type] of Object.entries(columns)) {
        if (!validateField(row[key], type)) throw new Error(`Invalid ${name}[${index}].${key}`);
      }
    }
    const sorted = [...rows].sort((a, b) => compareKeys(keys, a, b));
    for (let index = 1; index < sorted.length; index++) {
      if (compareKeys(keys, sorted[index - 1], sorted[index]) === 0) throw new Error(`Duplicate key in ${name}`);
    }
    result[name] = sorted;
  }
  return result;
}

function digest(rows, columns) {
  const hash = createHash('sha256');
  for (const row of rows) hash.update(JSON.stringify(columns.map(key => row[key])) + '\n');
  return hash.digest('hex');
}

async function loadAndReconcile(db, spec, source) {
  const { table, columns, keys } = spec;
  const names = Object.keys(columns);
  const definitions = Object.entries(columns)
    .map(([key, type]) => key + ' ' + (typeof type === 'number' ? 'text' : type)).join(', ');
  const { rows: inserted } = await db.query(`
    WITH added AS (
      INSERT INTO ${table} (${names.join(', ')})
      SELECT ${names.join(', ')} FROM jsonb_to_recordset($1::jsonb) AS src(${definitions})
      ON CONFLICT (${keys.join(', ')}) DO NOTHING
      RETURNING 1
    ) SELECT count(*)::int AS count FROM added`, [JSON.stringify(source)]);
  const expressions = names.map(key => columns[key] === 'date' ? `to_char(${key}, 'YYYY-MM-DD') AS ${key}` : key);
  const { rows: target } = await db.query(`SELECT ${expressions.join(', ')} FROM ${table} ORDER BY ${keys.join(', ')}`);
  if (target.length !== source.length) {
    throw new Error(`${table} count mismatch: source ${source.length}, target ${target.length}`);
  }
  for (const [index, row] of source.entries()) {
    for (const key of names) {
      if (row[key] !== target[index][key]) {
        throw new Error(`${table} conflict on ${keys.map(k => row[k]).join('/')} in column ${key}`);
      }
    }
  }
  const dates = {};
  for (const field of names.filter(key => columns[key] === 'date')) {
    let earliest = null, latest = null, present = 0;
    for (const row of target) {
      const value = row[field];
      if (value === null) continue;
      present++;
      if (earliest === null || value < earliest) earliest = value;
      if (latest === null || value > latest) latest = value;
    }
    dates[field] = { present, missing: target.length - present, earliest, latest };
  }
  return {
    sourceCount: source.length, targetCount: target.length, inserted: inserted[0].count,
    sourceSha256: digest(source, names), targetSha256: digest(target, names), dates,
  };
}

async function reconcileRelations(db) {
  const report = {};
  for (const [child, foreignKey, parent] of relations) {
    const { rows } = await db.query(`
      SELECT count(*)::int AS total, count(p.id)::int AS matched
      FROM ${child} c LEFT JOIN ${parent} p ON p.id = c.${foreignKey}`);
    if (rows[0].total !== rows[0].matched) throw new Error(`Unmatched ${child}.${foreignKey} reference`);
    report[child + '.' + foreignKey] = rows[0];
  }
  return report;
}

function quoteIdentifier(value) {
  return '"' + value.replaceAll('"', '""') + '"';
}

async function repairIdentity(db, table, rows) {
  const metadata = await db.query(`
    SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.oid = pg_get_serial_sequence($1, 'id')::regclass`, [table]);
  const identity = metadata.rows[0];
  if (!identity) throw new Error(`Missing identity sequence for ${table}`);
  const sequence = quoteIdentifier(identity.nspname) + '.' + quoteIdentifier(identity.relname);
  const state = (await db.query(`SELECT last_value::text, is_called FROM ${sequence}`)).rows[0];
  const currentNext = Number(state.last_value) + (state.is_called ? 1 : 0);
  const maxId = rows.at(-1)?.id ?? 0;
  const next = Math.max(currentNext, maxId + 1);
  if (next > 2147483647) throw new Error(`No generated integer ID available for ${table}`);
  if (next > currentNext) {
    // RESTART is transactional. setval would survive a later rollback.
    await db.query(`ALTER SEQUENCE ${sequence} RESTART WITH ${next}`);
  }
  return { maxId, nextId: next };
}

// The caller owns one dedicated connection for the duration of this operation.
async function importClinical(db, snapshot) {
  const source = prepareSource(snapshot);
  const report = { tables: {}, references: {}, identities: {} };
  await db.query('BEGIN');
  try {
    await db.query(`LOCK TABLE ${tableSpecs.map(spec => spec.table).join(', ')} IN SHARE ROW EXCLUSIVE MODE`);
    for (const spec of tableSpecs) {
      report.tables[spec.table] = await loadAndReconcile(db, spec, source[spec.name]);
    }
    report.references = await reconcileRelations(db);
    for (const spec of tableSpecs.filter(spec => spec.keys[0] === 'id')) {
      report.identities[spec.table] = await repairIdentity(db, spec.table, source[spec.name]);
    }
    await db.query('COMMIT');
    return report;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function initializeSimulation(db) {
  for (const schema of ['customers', 'visits', 'vets']) {
    await db.exec(await readFile(path.join(__dirname, '../db', schema + '.sql'), 'utf8'));
  }
}

async function main(args) {
  let file = path.join(__dirname, '../fixtures/clinical.json');
  let apply = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--apply') apply = true;
    else if (args[i] === '--file' && args[i + 1] && !args[i + 1].startsWith('--')) file = args[++i];
    else throw new Error('Usage: node scripts/import-clinical.cjs [--file export.json] [--apply]');
  }
  const snapshot = JSON.parse(await readFile(file, 'utf8'));
  let db;
  try {
    if (apply) {
      if (!process.env.DATABASE_URL) throw new Error('--apply requires DATABASE_URL');
      const { Client } = require('pg');
      db = new Client({ connectionString: process.env.DATABASE_URL });
      await db.connect();
    } else {
      const { PGlite } = require('@electric-sql/pglite');
      db = new PGlite();
      await initializeSimulation(db);
    }
    const report = await importClinical(db, snapshot);
    console.log(JSON.stringify({ destination: apply ? 'postgresql' : 'simulation', ...report }, null, 2));
  } finally {
    if (db) await (apply ? db.end() : db.close());
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { importClinical, initializeSimulation };
