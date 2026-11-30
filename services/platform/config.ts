export const services = {
  gateway: ['api-gateway', 8080],
  customers: ['customers-service', 8081],
  visits: ['visits-service', 8082],
  vets: ['vets-service', 8083],
  genai: ['genai-service', 8084],
  admin: ['admin-server', 9090],
  web: ['web', 3000],
} as const;

export type Service = keyof typeof services;
export type Backend = Exclude<Service, 'web'>;

function httpOrigin(value: string, key: string) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) throw new Error('Invalid origin in ' + key);
  return url.origin;
}

export function serviceUrl(name: Service): string {
  const [host, port] = services[name];
  const key = name.toUpperCase() + '_URL';
  return httpOrigin(process.env[key] || 'http://' + host + ':' + port, key);
}

function portNumber(value: string | undefined, fallback: number) {
  if (!value) return fallback;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) throw new Error('Invalid service port');
  return Number(value);
}

export function config(name: Backend) {
  const profile = process.env.NODE_ENV || 'development';
  if (!['production','development','test'].includes(profile)) throw new Error('Invalid NODE_ENV');
  for (const service of Object.keys(services) as Service[]) serviceUrl(service);
  const database = ['customers','visits','vets'].includes(name);
  let databaseUrl = database ? process.env.DATABASE_URL : undefined;
  if (database && !databaseUrl && process.env.PGHOST && process.env.PGPASSWORD) {
    const url = new URL('postgresql://localhost/petclinic');
    if (!/^(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])$/.test(process.env.PGHOST)) throw new Error('Invalid PGHOST');
    url.hostname = process.env.PGHOST;
    url.username = name;
    url.password = encodeURIComponent(process.env.PGPASSWORD);
    databaseUrl = url.href;
  }
  if (database && (!databaseUrl || !['postgresql:', 'postgres:'].includes(new URL(databaseUrl).protocol)))
    throw new Error('PostgreSQL DATABASE_URL is required for ' + name);
  if (name === 'admin' && !process.env.ADMIN_TOKEN) throw new Error('ADMIN_TOKEN is required');
  const port = portNumber(process.env.PORT, services[name][1]);
  const managementPort = portNumber(process.env.MANAGEMENT_PORT, 9100);
  if (port === managementPort) throw new Error('Management and application ports must differ');
  return { name, profile, databaseUrl, port, managementPort };
}

export function healthUrl(name: Service) {
  if (name === 'web') return serviceUrl(name) + '/health';
  const url = new URL(serviceUrl(name));
  url.port = String(portNumber(process.env[name.toUpperCase() + '_MANAGEMENT_PORT'] || process.env.MANAGEMENT_PORT, 9100));
  return url.origin + '/actuator/health';
}
