import mysql from 'mysql2/promise';
import { isIP } from 'node:net';
import { hsqlDatabase } from './hsql.mjs';

const services = ['customers', 'visits', 'vets'];

// Keep the driver's URI merge out of this path: it replaces explicit falsy
// values, including an intentionally empty password, with values from the DSN.
export function mysqlConnectionOptions(parsed) {
  const host = decodeURIComponent(parsed.hostname).replace(/^\[(.*)\]$/, '$1');
  if (parsed.protocol !== 'mysql:' || !host || parsed.hash) throw new Error('Invalid MySQL database URL');
  const options = {
    host, port: parsed.port ? Number(parsed.port) : 3306,
    database: decodeURIComponent(parsed.pathname.slice(1)),
    user: decodeURIComponent(parsed.username), password: decodeURIComponent(parsed.password),
    multipleStatements: false, dateStrings: true,
  };
  const seen = new Set();
  for (const [name, value] of parsed.searchParams) {
    // All supported TLS spellings select a single encryption policy.
    const key = ['ssl', 'useSSL', 'sslMode'].includes(name) ? 'ssl'
      : name === 'serverTimezone' ? 'timezone' : name;
    if (seen.has(key)) throw new Error('Duplicate MySQL URL option ' + name);
    seen.add(key);
    switch (key) {
      case 'ssl': {
        const mode = value.toUpperCase();
        if (name === 'sslMode' ? mode === 'DISABLED' : mode === 'FALSE') break;
        if (!(name === 'sslMode' ? mode === 'VERIFY_IDENTITY' : mode === 'TRUE')) {
          throw new Error('Unsupported MySQL ' + name + ' value. Use sslMode=VERIFY_IDENTITY or sslMode=DISABLED.');
        }
        // mysql2 passes the hostname to its certificate identity check only
        // for DNS names. Require one when verifying the server identity.
        if (isIP(host)) throw new Error('MySQL TLS identity verification requires a DNS hostname');
        options.ssl = { rejectUnauthorized: true, verifyIdentity: true };
        break;
      }
      case 'user':
      case 'password':
      case 'charset':
        options[key] = value;
        break;
      case 'connectTimeout':
      case 'connectionLimit':
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
          throw new Error('Invalid numeric MySQL URL option ' + name);
        }
        options[key] = Number(value);
        break;
      case 'timezone': {
        const zone = value === 'UTC' ? 'Z' : value;
        if (!/^(?:local|Z|[+-]\d{2}:\d{2})$/.test(zone)) throw new Error('Unsupported MySQL time zone');
        options.timezone = zone;
        break;
      }
      case 'multipleStatements':
      case 'dateStrings':
        // These are fixed properties of the clinical adapter.
        break;
      default:
        throw new Error('Unsupported MySQL URL option ' + name);
    }
  }
  return options;
}

export function openDatabase(service, env = process.env) {
  if (!services.includes(service)) throw new Error('Unknown clinical database');
  const prefix = service.toUpperCase() + '_DATABASE_';
  const url = env[prefix + 'URL'];
  if (!url) throw new Error(prefix + 'URL must point to an existing database');

  if (url.startsWith('jdbc:hsqldb:')) {
    if (!/^jdbc:hsqldb:(file:.+|(?:hsqls?|https?):\/\/.+)/.test(url)) {
      throw new Error('HSQLDB requires an existing file or server database');
    }
    const parts = url.split(';');
    if (parts.some(part => /^\s*ifexists\s*=/i.test(part) && !/^ifexists=true$/i.test(part))) {
      throw new Error('HSQLDB requires ifexists=true');
    }
    const existing = parts.filter(part => !/^ifexists=true$/i.test(part)).join(';');
    return hsqlDatabase({
      url: existing + ';ifexists=true',
      user: env[prefix + 'USER'] ?? 'SA',
      password: env[prefix + 'PASSWORD'] ?? '',
      jar: env.HSQLDB_JAR || '/usr/share/java/hsqldb.jar',
    });
  }

  if (!/^(jdbc:)?mysql:\/\//.test(url)) throw new Error('Unsupported clinical database URL');
  const options = mysqlConnectionOptions(new URL(url.replace(/^jdbc:/, '')));
  if (!options.database) throw new Error('MySQL requires a host and database name');
  const pool = mysql.createPool({
    ...options,
    user: env[prefix + 'USER'] ?? options.user,
    password: env[prefix + 'PASSWORD'] ?? options.password,
  });
  return {
    async query(sql, params = []) {
      const [rows] = await pool.execute(sql, params);
      return rows.map(row => Object.fromEntries(
        Object.entries(row).map(([name, value]) => [name.toLowerCase(), value]),
      ));
    },
    async execute(sql, params = []) {
      const [result] = await pool.execute(sql, params);
      return { affectedRows: result.affectedRows, insertId: result.insertId };
    },
    close: () => pool.end(),
  };
}
