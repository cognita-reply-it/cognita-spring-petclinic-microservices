const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { buildMemoryReader, currentRss } = require('../scripts/verify-build-memory.cjs');

test('build verification returns native measurements and propagates unrelated failures', () => {
  const nativeMeasurement = { rss: 123, external: 456 };
  const native = Object.assign(() => nativeMeasurement, { rss: () => nativeMeasurement.rss });
  const reader = buildMemoryReader(native, '/unused');
  assert.equal(reader(), nativeMeasurement);
  assert.equal(reader.rss(), nativeMeasurement.rss);

  for (const [code, syscall] of [['EACCES', 'uv_resident_set_memory'], ['ENOENT', 'open']]) {
    const error = Object.assign(new Error(), { code, syscall });
    const fail = () => { throw error; };
    const failingReader = buildMemoryReader(Object.assign(fail, { rss: fail }), '/unused');
    assert.throws(failingReader, actual => actual === error);
    assert.throws(failingReader.rss, actual => actual === error);
  }
});

test('RSS samples must be recent, positive integers for the requested PID', () => {
  const now = Date.now();
  const sample = { sampledAt: now, rssBytesByPid: { 12: 345 } };
  assert.equal(currentRss(sample, 12, now), 345);
  assert.equal(currentRss(sample, 13, now), undefined);
  assert.equal(currentRss(sample, 12, now - 1), undefined);
  assert.equal(currentRss(sample, 12, now + 2001), undefined);
  assert.equal(currentRss({}, 12, now), undefined);
  for (const rss of [0, -1, 1.5, '345']) {
    assert.equal(currentRss({ sampledAt: now, rssBytesByPid: { 12: rss } }, 12, now), undefined);
  }
});

test('a missing libuv RSS reading waits for this PID and exposes measured fields only', t => {
  const error = Object.assign(new Error(), { code: 'ENOENT', syscall: 'uv_resident_set_memory' });
  const fail = () => { throw error; };
  const reader = buildMemoryReader(Object.assign(fail, { rss: fail }), 'metrics-fixture');
  let reads = 0;
  t.mock.method(fs, 'readFileSync', path => {
    assert.equal(path, 'metrics-fixture');
    const rssBytesByPid = ++reads === 1 ? {} : { [process.pid]: 12345 };
    return JSON.stringify({ sampledAt: Date.now(), rssBytesByPid });
  });
  const memory = reader();
  assert.equal(reads, 2);
  assert.equal(memory.rss, 12345);
  assert.ok(memory.heapTotal >= memory.heapUsed && memory.heapUsed > 0);
  assert.throws(() => memory.external, actual => actual === error);
  assert.throws(() => memory.arrayBuffers, actual => actual === error);
  assert.equal(reader.rss(), 12345);
});
