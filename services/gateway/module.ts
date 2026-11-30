import { All, BadGatewayException, BadRequestException, Controller, ForbiddenException,
  Module, NotFoundException, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { serviceUrl } from '../platform/config';
import { Circuit } from './circuit';

type Backend = 'customers' | 'visits' | 'vets' | 'genai' | 'web' | 'admin';
const apiRoutes = new Map<string, Backend>([
  ['customer', 'customers'], ['visit', 'visits'], ['vet', 'vets'], ['genai', 'genai'],
]);
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const chatFallback = 'Chat is currently unavailable. Please try again later.';
const privatePaths = /^\/(?:actuator|metrics|health|healthz|ready|readyz|live|livez|management)(?:\/|$)/i;
const timeoutMs = 10_000;

function checkedPath(raw: string) {
  // Accepted paths contain unambiguous segments. Keep query strings opaque.
  if (!raw.startsWith('/') || raw.includes('//')) throw new BadRequestException('Invalid path');
  const segments = raw.split('/').map(part => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      throw new BadRequestException('Invalid path');
    }
    if (decoded === '.' || decoded === '..' || /[\\/%?#;\u0000-\u001f\u007f]/.test(decoded)) {
      throw new BadRequestException('Invalid path');
    }
    return decoded;
  });
  return segments.join('/');
}

function requireSameOrigin(req: FastifyRequest) {
  if (safeMethods.has(req.method)) return;
  if (req.headers['sec-fetch-site'] === 'cross-site') throw new ForbiddenException();
  const {origin, referer} = req.headers;
  if (!origin && !referer) return;
  try {
    const expected = new URL(req.protocol + '://' + req.host).origin;
    if ((origin ?? new URL(referer!).origin) === expected) return;
  } catch {
    // An invalid Host, Origin or Referer cannot establish a same-origin request.
  }
  throw new ForbiddenException();
}

function headersFor(req: FastifyRequest, backend: Backend) {
  const headers = new Headers();
  for (const name of ['accept', 'content-type', 'accept-language', 'if-none-match', 'if-modified-since',
    'range', 'if-range', 'traceparent', 'tracestate', 'x-request-id']) {
    const value = req.headers[name];
    if (typeof value === 'string') headers.set(name, value);
  }
  if (backend === 'web') {
    for (const name of ['rsc', 'next-router-state-tree', 'next-router-prefetch', 'next-url']) {
      const value = req.headers[name];
      if (typeof value === 'string') headers.set(name, value);
    }
  }
  if (backend === 'admin' && req.headers.authorization) {
    headers.set('authorization', req.headers.authorization);
  }
  if (backend === 'genai') {
    const cookie = req.headers.cookie?.split(';').map(cookie => cookie.trim())
      .find(cookie => /^petclinic_chat=[A-Za-z0-9._~-]+$/.test(cookie));
    if (cookie) headers.set('cookie', cookie);
  }
  return headers;
}

function requestBody(req: FastifyRequest): string | undefined {
  if (req.method === 'GET' || req.method === 'HEAD' || req.body === undefined) return;
  if (/^(application\/json|application\/[\w.-]+\+json)(;|$)/i.test(req.headers['content-type'] || '')) {
    return JSON.stringify(req.body);
  }
  if (typeof req.body === 'string') return req.body;
  return JSON.stringify(req.body);
}

function endpoint(backend: Backend, path: string, search = '') {
  const url = new URL(serviceUrl(backend));
  url.pathname = path;
  url.search = search;
  return url;
}

async function forward(reply: FastifyReply, response: Response, backend: Backend, url: URL, prefix = '') {
  const location = response.headers.get('location');
  if (location) {
    const destination = new URL(location, url);
    if (destination.origin !== url.origin || privatePaths.test(checkedPath(destination.pathname))) {
      await response.body?.cancel();
      throw new BadGatewayException('Invalid upstream redirect');
    }
    reply.header('location', prefix + destination.pathname + destination.search + destination.hash);
  }
  // fetch decompresses upstream bodies. Forward only headers that still describe the payload.
  for (const name of ['content-type', 'cache-control', 'etag', 'last-modified', 'vary', 'accept-ranges',
    'content-range', 'content-disposition', 'retry-after', 'www-authenticate', 'allow']) {
    const value = response.headers.get(name);
    if (value !== null) reply.header(name, value);
  }
  if (backend === 'genai') {
    const cookies = response.headers.getSetCookie().filter(cookie => cookie.startsWith('petclinic_chat='));
    if (cookies.length) reply.header('set-cookie', cookies);
  }
  return reply.code(response.status).send(response.body ?? undefined);
}

interface Visit {
  id: number | null;
  petId: number | null;
  date: string | null;
  description: string | null;
}
interface Pet {
  id: number;
  birthDate: string | null;
  name: string | null;
  type: {name: string} | null;
  visits?: Visit[];
}
interface Owner {
  id: number;
  firstName: string;
  lastName: string;
  address: string;
  city: string;
  telephone: string;
  pets: Pet[];
}

function visitDetails(visit: Visit) {
  return { id: visit.id, petId: visit.petId, date: visit.date ?? null, description: visit.description ?? null };
}

@Controller()
class GatewayController {
  private readonly circuits = new Map<string, Circuit>();

  private circuit(name: string) {
    let circuit = this.circuits.get(name);
    if (!circuit) {
      circuit = new Circuit();
      this.circuits.set(name, circuit);
    }
    return circuit;
  }

  private async ownerDetails(ownerId: string, req: FastifyRequest, reply: FastifyReply) {
    if (!/^-?\d+$/.test(ownerId) || +ownerId < -2147483648 || +ownerId > 2147483647) {
      throw new BadRequestException('Invalid owner ID');
    }
    const url = endpoint('customers', '/owners/' + Number(ownerId));
    const read = (target: URL) => fetch(target, { headers: headersFor(req, 'customers'),
      redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    let owner: Owner;
    try {
      const response = await read(url);
      if (!response.ok) return forward(reply, response, 'customers', url, '/api/customer');
      // A missing customer is represented as an empty result by the legacy join.
      const data = await response.json() as Owner | null;
      if (data === null) return reply.code(200).send();
      owner = data;
      if (!Array.isArray(owner.pets)) throw new Error('Invalid owner');
    } catch {
      return reply.code(503).send({message: 'Customers service unavailable'});
    }
    let visits: Visit[] = [];
    if (owner.pets.length) {
      try {
        visits = await this.circuit('getOwnerDetails').run(async () => {
          const search = new URLSearchParams({petId: owner.pets.map(pet => pet.id).join(',')});
          const response = await read(endpoint('visits', '/pets/visits', search.toString()));
          if (!response.ok) {
            await response.body?.cancel();
            throw new Error('Visits unavailable');
          }
          const data = await response.json() as {items: Visit[]};
          if (!Array.isArray(data?.items) || data.items.some(visit => !visit)) throw new Error('Invalid visits');
          return data.items;
        }, () => false);
      } catch {
        // Owner details remain available during a visits outage.
      }
    }
    const byPet = new Map<number | null, Visit[]>();
    for (const visit of visits) {
      if (!byPet.has(visit.petId)) byPet.set(visit.petId, []);
      byPet.get(visit.petId)!.push(visit);
    }
    const pets = owner.pets.map(pet => ({
      id: pet.id, name: pet.name, birthDate: pet.birthDate, type: pet.type && {name: pet.type.name},
      visits: [...(pet.visits ?? []), ...(byPet.get(pet.id) ?? [])].map(visitDetails),
    }));
    const {id, firstName, lastName, address, city, telephone} = owner;
    return reply.send({id, firstName, lastName, address, city, telephone, pets});
  }

  @All('*')
  async route(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    const raw = req.raw.url || '/';
    const queryStart = raw.indexOf('?');
    const path = checkedPath(queryStart < 0 ? raw : raw.slice(0, queryStart));
    const search = queryStart < 0 ? '' : raw.slice(queryStart);
    if (privatePaths.test(path)) throw new NotFoundException();
    requireSameOrigin(req);
    if (path === '/fallback' && req.method === 'POST') return reply.code(503).send(chatFallback);
    const owner = /^\/api\/gateway\/owners\/([^/]+)\/?$/.exec(path);
    if (owner && req.method === 'GET') return this.ownerDetails(owner[1], req, reply);

    let backend: Backend = 'web';
    let upstreamPath = path;
    let prefix = '';
    if (path === '/admin' || path.startsWith('/admin/')) {
      backend = 'admin';
    } else if (path === '/api' || path.startsWith('/api/')) {
      const [, , alias] = path.split('/');
      const api = apiRoutes.get(alias);
      if (!api) throw new NotFoundException();
      backend = api;
      prefix = '/api/' + alias;
      upstreamPath = path.slice(prefix.length) || '/';
      if (privatePaths.test(upstreamPath)) throw new NotFoundException();
    } else if (req.method !== 'GET' && req.method !== 'HEAD') {
      throw new NotFoundException();
    }
    const url = endpoint(backend, upstreamPath, search);
    const options: RequestInit = {method: req.method, headers: headersFor(req, backend),
      body: requestBody(req), redirect: 'manual'};
    let response: Response;
    try {
      response = await this.circuit(backend).run(async () => {
        const send = () => fetch(url, {...options, signal: AbortSignal.timeout(timeoutMs)});
        const result = await send();
        if (prefix && req.method === 'POST' && result.status === 503) {
          await result.body?.cancel();
          return send();
        }
        return result;
      }, response => response.status >= 500);
    } catch {
      return reply.code(503).send(backend === 'genai' ? chatFallback : {message: 'Service unavailable'});
    }
    if (backend === 'genai' && response.status === 503) {
      await response.body?.cancel();
      return reply.code(503).send(chatFallback);
    }
    return forward(reply, response, backend, url, prefix);
  }
}

@Module({controllers: [GatewayController]})
export class GatewayModule {}
