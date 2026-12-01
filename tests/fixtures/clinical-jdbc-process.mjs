#!/usr/bin/env node
// Deterministic peer for the JDBC transport test. It checks the complete
// wire representation, including an empty field and non-ASCII text.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const encode = value => Buffer.from(value).toString('base64');
const decode = value => Buffer.from(value, 'base64').toString('utf8');
let connected = false;
let lostConnection = false;
for await (const line of createInterface({ input: process.stdin })) {
  const values = line.split('\t');
  if (!connected) {
    assert.deepEqual(values.map(decode), ['jdbc:hsqldb:file:sandbox;ifexists=true', 'SA', '']);
    appendFileSync(process.env.TEST_JDBC_REQUEST_LOG, 'connect\n');
    process.stdout.write('ready\n');
    connected = true;
    continue;
  }
  const [kind, sql, ...params] = values;
  if (lostConnection) {
    process.stdout.write('error\t08003\t' + encode('Connection closed') + '\n');
    continue;
  }
  if (decode(sql) === 'INSERT INTO owners (first_name) VALUES (?)') {
    assert.deepEqual([kind, ...params], ['execute', 's' + encode('Renée\tL.')]);
    process.stdout.write('updated\t1\t11\n');
  } else if (decode(sql) === 'SELECT id, first_name, city FROM owners WHERE id=?') {
    assert.deepEqual([kind, ...params], ['query', 'i11']);
    const columns = ['id', 'first_name', 'city'].map(encode).join('\t');
    process.stdout.write(`columns\t${columns}\nrow\ti11\ts${encode('Renée\tL.')}\t-\nend\n`);
  } else if (decode(sql) === 'UPDATE owners SET city=? WHERE id=?') {
    assert.deepEqual([kind, ...params], ['execute', 's' + encode('Vienna'), 'i11']);
    appendFileSync(process.env.TEST_JDBC_REQUEST_LOG, 'write\n');
    lostConnection = true;
    process.stdout.write('error\t08006\t' + encode('Connection lost after write') + '\n');
  } else {
    assert.deepEqual([kind, ...params], ['execute', '-']);
    process.stdout.write('error\t23502\t' + encode('Null pet_id') + '\n');
  }
}
