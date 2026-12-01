import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { createAdmin } from '../server/admin.mjs';
import { createGateway } from '../server/gateway.mjs';
import { createClinical } from '../server/clinical/app.mjs';
import { createGenai } from '../server/genai/app.mjs';
import { services, serviceUrl } from '../server/platform.mjs';
import { fixtureDatabases } from './fixtures/clinical-db.mjs';
import { createHttpTransport } from './http-transport.mjs';
import { currentRss } from './current-rss.mjs';

const file = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

function samples(text) {
  return text.trim().split('\n').filter(line => !line.startsWith('#')).map(line => {
    const [, name, rawLabels, value] = /^(\w+)\{([^}]*)\} (\S+)$/.exec(line);
    const labels = Object.fromEntries([...rawLabels.matchAll(/(\w+)="([^"]*)"/g)].map(([, key, v]) => [key, v]));
    return { name, labels, value: Number(value) };
  });
}

// Evaluate the dashboard's business count selectors against scraped samples.
function businessCount(expr, all) {
  const [, name, criteria] = /^sum\((\w+)\{(.+)\}\)$/.exec(expr);
  const filters = [...criteria.matchAll(/(\w+)="([^"]+)"/g)];
  const matching = all.filter(s => s.name === name && filters.every(([, key, value]) => s.labels[key] === value));
  assert.ok(matching.length > 0, 'No series for ' + expr);
  return matching.reduce((sum, s) => sum + s.value, 0);
}

test('Compose discovery, dashboard provisioning and all six Prometheus jobs observe the running application', async t => {
  const compose = parse(await file('docker-compose.yml'), { merge: true });
  const prometheus = parse(await file('docker/prometheus/prometheus.yml'));
  const datasource = parse(await file('docker/grafana/provisioning/datasources/all.yml')).datasources[0];
  const dashboard = JSON.parse(await file('docker/grafana/dashboards/grafana-petclinic-dashboard.json'));
  assert.ok(compose.services[new URL(datasource.url).hostname]);
  assert.ok(dashboard.panels.every(panel => panel.datasource === datasource.name));
  const jobs = prometheus.scrape_configs.filter(job => job.job_name !== 'prometheus');
  assert.equal(jobs.length, services.length);

  const transport = createHttpTransport(t);
  const db = fixtureDatabases('mysql');
  const apps = {
    gateway: await createGateway(), genai: await createGenai(),
    admin: await createAdmin({ env: {}, fetchImpl: transport.fetch }),
  };
  for (const service of ['customers', 'visits', 'vets']) apps[service] = await createClinical(service, db[service]);
  const origins = new Map();
  for (const id of services) {
    t.after(() => apps[id].close());
    const url = new URL(serviceUrl(id, {}));
    const service = compose.services[url.hostname];
    assert.ok(service.environment.includes('PORT=' + url.port));
    assert.ok(service.ports.includes(url.port + ':' + url.port));
    assert.ok(service.healthcheck.test.includes('node'));
    transport.origin(url.hostname, apps[id].getHttpServer());
    origins.set(id, url.origin);
  }
  async function send(id, path, status, data, method) {
    const response = await transport.fetch(origins.get(id) + path, {
      method: method ?? (data === undefined ? 'GET' : 'POST'),
      headers: data === undefined ? {} : { 'content-type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal(response.status, status);
    return response;
  }

  const registry = await (await send('admin', '/instances', 200)).json();
  assert.equal(registry.length, services.length);
  assert.ok(registry.every(instance => instance.statusInfo.status === 'UP'));
  const fields = { firstName: 'Test', lastName: 'Metrics', address: '4 Oak', city: 'Madison', telephone: '1234567890' };
  const owner = await (await send('customers', '/owners', 201, fields)).json();
  const ownerPath = '/owners/' + owner.id;
  await send('customers', ownerPath, 204, fields, 'PUT');
  await send('customers', '/owners', 400, {});
  const pet = await (await send('customers', ownerPath + '/pets', 201, { name: 'Joy', typeId: 2 })).json();
  const visitPath = ownerPath + '/pets/' + pet.id + '/visits';
  await send('visits', visitPath, 201, { description: 'Vaccination' });
  await send('visits', visitPath, 201, { description: 'Booster' });
  await send('visits', visitPath, 200);
  await send('visits', visitPath, 400, { description: 'x'.repeat(8193) });
  await send('vets', '/vets', 200);
  await send('gateway', '/api/unknown/pets', 404);
  await send('genai', '/chatclient', 405);

  const all = [];
  for (const job of jobs) {
    const [target] = job.static_configs[0].targets;
    const url = new URL('http://' + target + job.metrics_path);
    assert.ok([...origins.values()].includes(url.origin));
    assert.equal(url.hostname, job.job_name);
    // On proc-less verification hosts use the current sample of this same
    // process for the native RSS collector, scoped to this request.
    let injected;
    try {
      process.memoryUsage.rss();
    } catch (error) {
      if (error.code !== 'ENOENT' || error.syscall !== 'uv_resident_set_memory') throw error;
      const bytes = await currentRss();
      injected = t.mock.method(process.memoryUsage, 'rss', () => bytes);
    }
    const response = await transport.fetch(url);
    injected?.mock.restore();
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/plain/);
    const result = samples(await response.text());
    assert.ok(result.find(s => s.name === 'process_resident_memory_bytes').value > 0);
    for (const series of ['count', 'max', 'sum']) {
      const http = result.filter(s => s.name === 'http_server_requests_seconds_' + series);
      assert.ok(http.length > 0 && http.every(s => s.labels.application === 'petclinic' && s.value >= 0));
    }
    all.push(...result);
  }
  assert.equal(new Set(all.map(s => s.labels.service)).size, services.length);
  for (const [title, expected] of [['Owners Updated', 1], ['Owners Created', 1], ['Pets Created', 1], ['Visit Created', 2]]) {
    const panel = dashboard.panels.find(panel => panel.title === title);
    assert.equal(businessCount(panel.targets[0].expr, all), expected);
  }
  const rejected = all.find(s => s.name === 'petclinic_visit_seconds_count' && s.labels.method === 'create' && s.labels.exception === 'error');
  assert.equal(rejected.value, 1);
  assert.ok(all.some(s => s.name === 'http_server_requests_seconds_count' && s.labels.status === '400'));

  await db.customers.close();
  assert.equal((await (await send('admin', '/instances/customers', 200)).json()).statusInfo.status, 'DOWN');
  assert.equal((await (await send('admin', '/instances/vets', 200)).json()).statusInfo.status, 'UP');
  t.mock.method(process.memoryUsage, 'rss', () => {
    throw Object.assign(new Error(), { code: 'ENOENT', syscall: 'uv_resident_set_memory' });
  });
  const withoutProc = samples(await (await send('admin', '/actuator/prometheus', 200)).text());
  assert.ok(withoutProc.some(s => s.name === 'http_server_requests_seconds_count'));
  assert.ok(!withoutProc.some(s => s.name === 'process_resident_memory_bytes'));
});
