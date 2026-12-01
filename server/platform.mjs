import { isIP } from 'node:net';

const peers = {
  gateway: ['api-gateway', 8080], customers: ['customers-service', 8081],
  visits: ['visits-service', 8082], vets: ['vets-service', 8083],
  genai: ['genai-service', 8084], admin: ['admin-server', 9090],
};

export const services = Object.freeze(Object.keys(peers));

function peer(service) {
  if (!Object.hasOwn(peers, service)) throw new Error('Unknown Petclinic service ' + service);
  return peers[service];
}

function integer(value, key, max) {
  const number = Number(value);
  if (!/^\d+$/.test(String(value)) || number < 1 || number > max) {
    throw new Error(key + ' must be an integer between 1 and ' + max);
  }
  return number;
}

function hostname(value, key) {
  const name = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value;
  if (isIP(name)) return name;
  if (name.length > 253 || !name.replace(/\.$/, '').split('.').every(label =>
    /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))) throw new Error(key + ' must be a hostname or IP address');
  return name;
}

export function listenAddress(service, env = process.env) {
  const [, defaultPort] = peer(service);
  return [integer(env.PORT ?? defaultPort, 'PORT', 65535), hostname(env.HOST ?? '0.0.0.0', 'HOST')];
}

export function serviceUrl(service, env = process.env) {
  const [defaultHost, defaultPort] = peer(service);
  const prefix = service.toUpperCase();
  let configured = env[prefix + '_URL'];
  if (configured === undefined) {
    const host = hostname(env[prefix + '_HOST'] ?? defaultHost, prefix + '_HOST');
    const port = integer(env[prefix + '_PORT'] ?? defaultPort, prefix + '_PORT', 65535);
    configured = 'http://' + (isIP(host) === 6 ? '[' + host + ']' : host) + ':' + port;
  }
  // URL normalizes whitespace, default ports, dot segments and empty query
  // delimiters. Configuration accepts only a host with an optional port.
  if (!/^https?:\/\/[^\s/?#@\\]+\/?$/i.test(configured) || /:\/?$/.test(configured)) {
    throw new Error(prefix + '_URL must be an HTTP origin');
  }
  try {
    const url = new URL(configured);
    hostname(url.hostname, prefix + '_URL');
    if (url.port) integer(url.port, prefix + '_PORT', 65535);
    return url.origin;
  } catch {
    throw new Error(prefix + '_URL must be an HTTP origin');
  }
}

export function timeoutMs(env, key, fallback) {
  return integer(env[key] ?? fallback, key, 2147483647);
}

export function validateServiceConfig(service, env = process.env) {
  listenAddress(service, env);
  let dependencies = [];
  if (service === 'admin') {
    dependencies = services;
    timeoutMs(env, 'ADMIN_TIMEOUT_MS', 2000);
  } else if (service === 'gateway') {
    dependencies = ['customers', 'visits', 'vets', 'genai'];
    timeoutMs(env, 'GATEWAY_TIMEOUT_MS', 5000);
  } else if (service === 'genai') {
    dependencies = ['customers', 'vets'];
  }
  for (const dependency of dependencies) serviceUrl(dependency, env);
}

const operations = {
  customers: [
    ['GET', /^\/owners$/, 'owner', 'findAll'],
    ['POST', /^\/owners$/, 'owner', 'createOwner'],
    ['GET', /^\/owners\/[^/]+$/, 'owner', 'findOwner'],
    ['PUT', /^\/owners\/[^/]+$/, 'owner', 'updateOwner'],
    ['GET', /^\/petTypes$/, 'pet', 'getPetTypes'],
    ['POST', /^\/owners\/[^/]+\/pets$/, 'pet', 'processCreationForm'],
    ['GET', /^\/owners\/[^/]+\/pets\/[^/]+$/, 'pet', 'findPet'],
    ['PUT', /^\/owners\/[^/]+\/pets\/[^/]+$/, 'pet', 'processUpdateForm'],
  ],
  visits: [
    ['POST', /^\/owners\/[^/]+\/pets\/[^/]+\/visits$/, 'visit', 'create'],
    ['GET', /^\/owners\/[^/]+\/pets\/[^/]+\/visits$/, 'visit', 'read'],
    ['GET', /^\/pets\/visits$/, 'visit', 'read'],
  ],
};

function observe(timers, name, labels, seconds) {
  const key = name + '{' + labels + '}';
  const timer = timers.get(key) ?? { name, labels, count: 0, sum: 0, max: 0 };
  timer.count++;
  timer.sum += seconds;
  timer.max = Math.max(timer.max, seconds);
  timers.set(key, timer);
}

// Install before Nest maps its controllers so all responses are observed, including errors.
export function instrument(app, service, readiness = async () => {}, env = process.env) {
  const id = services.find(key => key === service || peers[key][0] === service);
  if (!id) throw new Error('Unknown service ' + service);
  validateServiceConfig(id, env);
  const timers = new Map();
  const commonLabels = 'application="petclinic",service="' + service + '"';
  app.use((req, res, next) => {
    const path = req.url.split('?')[0];
    if (req.method === 'GET' && path === '/actuator/health') {
      Promise.resolve().then(readiness).then(
        () => res.json({ status: 'UP', service }),
        () => res.status(503).json({ status: 'DOWN', service }),
      );
      return;
    }
    if (req.method === 'GET' && path === '/actuator/prometheus') {
      const lines = ['process_uptime_seconds{' + commonLabels + '} ' + process.uptime()];
      try {
        lines.push('process_resident_memory_bytes{' + commonLabels + '} ' + process.memoryUsage.rss());
      } catch (error) {
        // procfs can be absent in restricted Linux containers. Continue
        // exporting the other measurements when native RSS is unavailable.
        if (error.code !== 'ENOENT' || error.syscall !== 'uv_resident_set_memory') throw error;
      }
      for (const timer of timers.values()) {
        for (const stat of ['count', 'sum', 'max']) lines.push(timer.name + '_' + stat + '{' + timer.labels + '} ' + timer[stat]);
      }
      res.type('text/plain; version=0.0.4').send(lines.join('\n') + '\n');
      return;
    }
    const start = performance.now();
    res.once('finish', () => {
      const seconds = (performance.now() - start) / 1000;
      observe(timers, 'http_server_requests_seconds', commonLabels + ',status="' + res.statusCode + '"', seconds);
      const op = operations[id]?.find(([method, pattern]) => req.method === method && pattern.test(path));
      if (op) observe(timers, 'petclinic_' + op[2] + '_seconds', commonLabels + ',method="' + op[3] +
        '",exception="' + (res.statusCode >= 400 ? 'error' : 'none') + '"', seconds);
    });
    next();
  });
}
