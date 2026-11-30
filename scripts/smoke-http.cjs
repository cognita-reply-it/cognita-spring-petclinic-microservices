'use strict';
const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {setTimeout: delay} = require('node:timers/promises');
const [gateway, prometheus, grafana, zipkin] = process.argv.slice(2);
async function api(path, status = 200, body) {
  const options = body ? {method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify(body)} : {};
  const res = await fetch(gateway + path, options);
  assert.equal(res.status, status, path);
  return res;
}
async function eventually(check) {
  for (let i = 0; i < 30; i++) {
    try { return await check(); } catch (error) { if (i === 29) throw error; }
    await delay(2000);
  }
}
async function main() {
  assert.match(await (await api('/')).text(), /PetClinic/i);
  assert.match(await (await api('/owners/new')).text(), /Register Owner/i);
  const owner = await (await api('/api/customer/owners', 201, {firstName:'Synthetic', lastName:'Smoke',
    address:'123 Example', city:'Fixture', telephone:'001234567890'})).json();
  const pets = '/owners/' + owner.id + '/pets';
  const pet = await (await api('/api/customer' + pets, 201, {name:'Fixture Pet', typeId:1, birthDate:'2020-02-29'})).json();
  await api('/api/visit' + pets + '/' + pet.id + '/visits', 201, {date:'2025-01-31',description:'Smoke check'});
  await eventually(async () => {
    const services = await fetch(zipkin + '/api/v2/services');
    assert.equal(services.status, 200);
    assert.ok(Array.isArray(await services.json()));
  });
  const traceId = randomBytes(16).toString('hex');
  const parentId = randomBytes(8).toString('hex');
  const response = await fetch(gateway + '/api/gateway/owners/' + owner.id, {
    headers:{traceparent:'00-' + traceId + '-' + parentId + '-01'}});
  assert.equal(response.status, 200);
  const view = await response.json();
  assert.equal(view.pets[0].visits[0].date, '2025-01-31');
  await api('/api/customer/owners', 400, {});
  assert.deepEqual(await (await api('/api/vet/vets')).json(), []);
  assert.equal(await (await api('/api/genai/chatclient', 200, 'List owners')).text(),
    'Chat is currently unavailable. Please try again later.');
  await api('/admin', 401);
  const admin = await fetch(gateway + '/admin/services', {headers:{authorization:'Bearer ' + process.env.ADMIN_TOKEN}});
  assert.equal(admin.status, 200);
  const states = await admin.json();
  assert.equal(states.length, 7);
  assert.ok(states.every(item => item.status === 'UP'));
  await eventually(async () => {
    const results = await (await fetch(prometheus + '/api/v1/query?query=petclinic_http_requests_total')).json();
    const scraped = new Set(results.data.result.map(row => row.metric.service));
    for (const name of ['customers','visits','vets','gateway','genai','admin']) assert.ok(scraped.has(name), name);
  });
  await eventually(async () => {
    const spans = await (await fetch(zipkin + '/api/v2/trace/' + traceId)).json();
    const ingress = spans.find(span => span.localEndpoint.serviceName === 'gateway' && span.parentId === parentId);
    assert.ok(ingress);
    for (const name of ['customers','visits']) {
      assert.ok(spans.some(span => span.localEndpoint.serviceName === name && span.parentId === ingress.id));
    }
  });
  const dashboard = await fetch(grafana + '/api/dashboards/uid/69JXeR0iw', {
    headers:{authorization:'Basic ' + Buffer.from('admin:' + process.env.GRAFANA_PASSWORD).toString('base64')}});
  assert.equal(dashboard.status, 200);
  assert.match(process.env.COMPOSE_PROJECT_NAME || '', /^petclinic-smoke-[0-9a-f-]{36}$/);
  execFileSync('docker', ['compose','stop','visits-service'], {stdio: 'inherit'});
  const degraded = await (await api('/api/gateway/owners/' + owner.id)).json();
  assert.deepEqual(degraded.pets[0].visits, []);
  execFileSync('docker', ['compose','up','--no-build','--wait','--force-recreate','--no-deps','visits-service'], {stdio: 'inherit'});
  await eventually(async () => {
    const restored = await (await api('/api/gateway/owners/' + owner.id)).json();
    assert.deepEqual(restored, view);
  });
}
main().catch(error => {console.error(error); process.exitCode = 1;});
