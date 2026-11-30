import { Agent, request } from 'node:http';
import { duplexPair } from 'node:stream';

// Exercise Node's HTTP parser and the application's actual request listeners
// on a pair of connected streams, including both sides of proxied requests.
export function createHttpTransport(t) {
  const servers = new Map();
  const agent = new Agent({ keepAlive: false });
  agent.createConnection = ({ host }) => {
    const server = servers.get(host);
    if (!server) throw new Error('Unknown fixture host ' + host);
    const [client, peer] = duplexPair();
    server.emit('connection', peer);
    return client;
  };
  t.after(() => agent.destroy());

  function origin(hostname, server) {
    servers.set(hostname, server);
    return 'http://' + hostname;
  }

  function fetch(url, { method = 'GET', headers, body, signal } = {}) {
    return new Promise((resolve, reject) => {
      const req = request(url, { agent, method, headers, signal }, async incoming => {
        try {
          const chunks = [];
          for await (const chunk of incoming) chunks.push(chunk);
          const responseHeaders = new Headers();
          for (let i = 0; i < incoming.rawHeaders.length; i += 2) {
            responseHeaders.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
          }
          const empty = method === 'HEAD' || [204, 205, 304].includes(incoming.statusCode);
          resolve(new Response(empty ? null : Buffer.concat(chunks), {
            status: incoming.statusCode,
            headers: responseHeaders,
          }));
        } catch (error) {
          reject(error);
        }
      });
      req.once('error', reject);
      req.end(body);
    });
  }

  return { origin, fetch, agent };
}
