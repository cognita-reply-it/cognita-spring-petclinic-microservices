const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('yaml');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const compose = yaml.parse(read('docker-compose.yml'), {merge:true});
const dockerfile = read('docker/Dockerfile');
const {services: registry} = require('../dist/services/platform/config');

test('Compose application commands resolve to compiled Nest modules and internal health probes', () => {
  for (const [name, [host]] of Object.entries(registry)) {
    const service = compose.services[host];
    assert.ok(service);
    assert.equal(service.pull_policy, 'never');
    if (name === 'web') {
      assert.equal(service.build.target, 'web');
      assert.ok(service.healthcheck.test.join(' ').includes('3000/health'));
    } else {
      assert.deepEqual(service.command, [name]);
      const modules = require('../dist/services/' + name + '/module.js');
      assert.equal(typeof modules[name[0].toUpperCase() + name.slice(1) + 'Module'], 'function');
      assert.ok(service.healthcheck.test.join(' ').includes('9100/actuator/health'));
      assert.ok(service.image.startsWith('petclinic/backend:'));
    }
    if (name !== 'gateway') assert.equal(service.ports, undefined);
    if (name !== 'genai') assert.equal(service.environment?.OPENAI_API_KEY, undefined);
    if (name !== 'admin') assert.equal(service.environment?.ADMIN_TOKEN, undefined);
  }
  assert.equal(compose.services['customers-service'].build.target, 'backend');
  assert.match(dockerfile, /FROM node:24-bookworm-slim AS backend\n/);
  assert.match(dockerfile, /FROM node:24-bookworm-slim AS web\n/);
  assert.match(dockerfile, /npm ci --offline --ignore-scripts/);
  assert.doesNotMatch(dockerfile, /\b(?:mvn|java -jar)\b/);
});

test('private storage bootstraps schemas and grants each clinical role only its own schema', () => {
  const storage = compose.services.postgres;
  assert.equal(storage.ports, undefined);
  const mounts = storage.volumes.filter(v => v.includes('/docker-entrypoint-initdb.d/'));
  assert.equal(mounts.length, 4);
  for (const mount of mounts) assert.ok(fs.statSync(path.join(root, mount.split(':')[0])).isFile());
  const grants = read('docker/init-clinical.sql').split('\n').filter(line => line.startsWith('GRANT'));
  for (const name of ['customers','vets','visits']) {
    const own = grants.filter(line => line.endsWith(' TO ' + name + ';'));
    assert.ok(own.length >= 2);
    assert.ok(own.every(line => line.includes('SCHEMA ' + name + ' TO')));
    assert.equal(compose.services[name + '-service'].environment.PGHOST, 'postgres');
  }
});
