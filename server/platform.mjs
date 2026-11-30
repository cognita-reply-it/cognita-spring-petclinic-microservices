const peers = {
  gateway: ['api-gateway', 8080], customers: ['customers-service', 8081],
  visits: ['visits-service', 8082], vets: ['vets-service', 8083],
  genai: ['genai-service', 8084], admin: ['admin-server', 9090],
};

export const services = Object.keys(peers);
function port(value) {
  if (!/^\d+$/.test(String(value)) || +value < 1 || +value > 65535) throw new Error('Invalid service port');
  return Number(value);
}

export function listenAddress(service) {
  return [port(process.env.PORT ?? peers[service][1]), process.env.HOST || '0.0.0.0'];
}

export function serviceUrl(service) {
  const [host, defaultPort] = peers[service];
  const prefix = service.toUpperCase();
  const configured = process.env[prefix + '_URL'] ??
    ('http://' + (process.env[prefix + '_HOST'] || host) + ':' + port(process.env[prefix + '_PORT'] ?? defaultPort));
  const url = new URL(configured);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) throw new Error(prefix + '_URL must be an HTTP origin');
  return url.origin;
}

function businessOperation(service, method, path) {
  if (service === 'customers') {
    if (method === 'POST' && path === '/owners') return ['owner', 'createOwner'];
    if (method === 'PUT' && /^\/owners\/\d+$/.test(path)) return ['owner', 'updateOwner'];
    if (method === 'POST' && /^\/owners\/\d+\/pets$/.test(path)) return ['pet', 'processCreationForm'];
  }
  if (service === 'visits' && /^\/owners\/\d+\/pets\/\d+\/visits$/.test(path))
    return method === 'POST' ? ['visit', 'create'] : method === 'GET' ? ['visit', 'read'] : null;
}

// Install before Nest maps its controllers so all responses are observed, including errors.
export function instrument(app, service, readiness = async () => {}) {
  const timings = new Map();
  const operations = new Map();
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
      const lines = [];
      for (const [status, timer] of timings) {
        const labels = '{application="petclinic",service="' + service + '",status="' + status + '"}';
        for (const stat of ['count', 'sum', 'max'])
          lines.push('http_server_requests_seconds_' + stat + labels + ' ' + timer[stat]);
      }
      for (const [name, count] of operations) lines.push(name + ' ' + count);
      res.type('text/plain; version=0.0.4').send(lines.join('\n') + '\n');
      return;
    }
    const start = performance.now();
    res.once('finish', () => {
      const duration = (performance.now() - start) / 1000;
      const timer = timings.get(res.statusCode) || { count: 0, sum: 0, max: 0 };
      timer.count++;
      timer.sum += duration;
      timer.max = Math.max(timer.max, duration);
      timings.set(res.statusCode, timer);
      const op = businessOperation(service, req.method, path);
      if (op) {
        const name = 'petclinic_' + op[0] + '_seconds_count{method="' + op[1] +
          '",exception="' + (res.statusCode >= 400 ? 'error' : 'none') + '"}';
        operations.set(name, (operations.get(name) || 0) + 1);
      }
    });
    next();
  });
}
