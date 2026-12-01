import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const helper = fileURLToPath(new URL('./HsqlConnection.java', import.meta.url));
const encode = value => Buffer.from(value, 'utf8').toString('base64');
const decode = value => Buffer.from(value, 'base64').toString('utf8');

function parameter(value) {
  if (value === null) return '-';
  if (typeof value === 'string') return 's' + encode(value);
  if (Number.isSafeInteger(value)) return 'i' + value;
  throw new TypeError('Expected a SQL string, integer or null');
}

function field(value) {
  if (value === '-') return null;
  if (value.startsWith('i')) return Number(value.slice(1));
  if (value.startsWith('s')) return decode(value.slice(1));
  throw new Error('Unexpected JDBC response field');
}

// One JDBC connection owns one file lock. Operations run in submission order on
// that connection. A later request can reconnect after disconnection. A failed
// operation is never replayed because the database may already have committed.
export function hsqlDatabase({ url, user, password, jar }) {
  let connection;
  let queue = Promise.resolve();
  let closed = false;

  async function connect() {
    const child = spawn('java', ['--class-path', jar, helper], { stdio: ['pipe', 'pipe', 'ignore'] });
    const output = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const lines = output[Symbol.asyncIterator]();
    let failure;
    child.on('error', error => { failure = error; child.stdout.destroy(); });
    child.stdin.on('error', error => { failure = error; child.stdout.destroy(); });
    const exited = new Promise(resolve => child.once('close', resolve));
    const session = {
      async read() {
        const { value, done } = await lines.next();
        if (done) {
          await session.close();
          throw failure ?? new Error('HSQLDB JDBC helper exited. Check Java, driver, and database settings.');
        }
        if (value.startsWith('error\t')) {
          const [, state, message] = value.split('\t');
          const error = new Error(decode(message));
          error.code = state;
          // Connection exceptions leave the commit outcome unknown. Finish
          // this session before the queue opens a new one for its next caller.
          if (state.startsWith('08')) await session.close();
          throw error;
        }
        return value;
      },
      write(parts) {
        child.stdin.write(parts.join('\t') + '\n');
      },
      async close() {
        child.stdin.end();
        await exited;
      },
    };
    void exited.then(() => { if (connection === session) connection = undefined; });
    session.write([encode(url), encode(user), encode(password)]);
    try {
      if (await session.read() !== 'ready') throw new Error('Unexpected HSQLDB handshake');
    } catch (error) {
      await session.close();
      throw error;
    }
    return session;
  }

  function run(kind, sql, params) {
    if (closed) return Promise.reject(new Error('HSQLDB connection is closed'));
    const work = queue.then(async () => {
      const request = [kind, encode(sql), ...params.map(parameter)];
      connection ??= await connect();
      const session = connection;
      session.write(request);
      let columns;
      const rows = [];
      while (true) {
        const [tag, ...values] = (await session.read()).split('\t');
        switch (tag) {
          case 'columns':
            columns = values.map(decode);
            break;
          case 'row':
            rows.push(Object.fromEntries(columns.map((name, i) => [name, field(values[i])])));
            break;
          case 'end':
            return rows;
          case 'updated':
            return { affectedRows: Number(values[0]), insertId: Number(values[1]) };
          default:
            throw new Error('Unexpected HSQLDB response');
        }
      }
    });
    queue = work.catch(() => {});
    return work;
  }
  return {
    query: (sql, params = []) => run('query', sql, params),
    execute: (sql, params = []) => run('execute', sql, params),
    async close() {
      closed = true;
      await queue;
      if (connection) await connection.close();
    },
  };
}
