import { currentRss } from './current-rss.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

const unavailable = () => { throw Object.assign(new Error(), {code:'ENOENT', syscall:'uv_resident_set_memory'}); };
const fixture = {native: unavailable, file:'sample', pid:7, now:() => 10000, wait:async () => {}, attempts:2};
test('native RSS takes precedence and unrelated errors propagate', async () => {
  assert.equal(await currentRss({...fixture, native:() => 42}), 42);
  for (const [code, syscall] of [['EIO','uv_resident_set_memory'],['ENOENT','open']]) {
    const error = Object.assign(new Error(), {code,syscall});
    await assert.rejects(currentRss({...fixture,native:() => { throw error; }}), e => e === error);
  }
});
test('verification RSS requires recent positive bytes for the same PID', async () => {
  for (const [sampledAt,rssBytesByPid] of [[8000,{7:1}],[10001,{7:1}],[9999,{8:1}],[9999,{7:0}]]) {
    await assert.rejects(currentRss({...fixture,read:async () => JSON.stringify({sampledAt,rssBytesByPid})}), /No fresh RSS/);
  }
  let reads = 0;
  assert.equal(await currentRss({...fixture,read:async () => JSON.stringify({
    sampledAt:9999,rssBytesByPid: ++reads === 2 ? {7:123} : {},
  })}), 123);
});
test('verification runtime reports positive current RSS', async () => {
  assert.ok(await currentRss() > 0);
});
