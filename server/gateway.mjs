import 'reflect-metadata';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { All, Controller, Module, Req, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { instrument, serviceUrl } from './platform.mjs';

const services = new Map([
  ['customer', 'customers'],
  ['visit', 'visits'],
  ['vet', 'vets'],
  ['genai', 'genai'],
]);
const fallbackMessage = 'Chat is currently unavailable. Please try again later.';

// Resilience4j defaults use a 100-call window and ten half-open probes after a minute.
async function withCircuit(circuits, name, operation) {
  let state = circuits.get(name);
  if (!state || (state.reopenAt && Date.now() >= state.reopenAt)) {
    state = { outcomes: [], probes: state ? 10 : Infinity, reopenAt: 0 };
    circuits.set(name, state);
  }
  if (state.reopenAt || state.probes === 0) throw new Error('Upstream circuit is open');
  state.probes--;
  let failed = false;
  try {
    return await operation();
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    state.outcomes.push(Number(failed));
    if (state.outcomes.length > 100) state.outcomes.shift();
    const limit = Number.isFinite(state.probes) ? 10 : 100;
    if (state.outcomes.length >= limit) {
      const failures = state.outcomes.reduce((total, outcome) => total + outcome, 0);
      if (failures * 2 >= limit) state.reopenAt ||= Date.now() + 60_000;
      else if (limit === 10) circuits.delete(name);
    }
  }
}

function upstream(service, pathname, search = '') {
  const target = new URL(serviceUrl(service));
  target.pathname = pathname;
  target.search = search;
  return target;
}

function endToEndHeaders(original) {
  const headers = { ...original };
  const connection = headers.connection || '';
  for (const name of [...connection.split(','), 'connection', 'host', 'transfer-encoding',
    'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'upgrade']) {
    delete headers[name.trim().toLowerCase()];
  }
  return headers;
}

function timeoutSignal() {
  return AbortSignal.timeout(Number(process.env.GATEWAY_TIMEOUT_MS || 5000));
}

function sendUpstream(target, options, body) {
  const request = target.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolveResponse, reject) => {
    const upstreamRequest = request(target, options, resolveResponse);
    upstreamRequest.once('error', reject);
    upstreamRequest.end(body);
  });
}

async function proxy(request, response, target) {
  const { method } = request;
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const headers = endToEndHeaders(request.headers);
  if (body.length) headers['content-length'] = String(body.length);
  const options = { method, headers, signal: timeoutSignal() };
  let incoming = await sendUpstream(target, options, body);
  if (method === 'POST' && incoming.statusCode === 503) {
    incoming.destroy();
    incoming = await sendUpstream(target, options, body);
  }
  response.writeHead(incoming.statusCode, endToEndHeaders(incoming.headers));
  await pipeline(incoming, response);
}

function fields(value, names) {
  return Object.fromEntries(names.map(name => [name, value[name] ?? null]));
}

function visitDetails(visit) {
  return fields(visit, ['id', 'petId', 'date', 'description']);
}

async function ownerDetails(circuits, res, id) {
  const response = await fetch(upstream('customers', '/owners/' + id), { signal: timeoutSignal(), redirect: 'manual' });
  if (!response.ok) {
    await response.body?.cancel();
    return res.status(response.status).end();
  }
  const body = await response.text();
  const owner = body.length ? JSON.parse(body) : null;
  if (owner === null) return res.status(200).end();
  const pets = owner.pets.map(pet => ({
    ...fields(pet, ['id', 'name', 'birthDate']),
    type: pet.type ? fields(pet.type, ['name']) : null,
    visits: (pet.visits ?? []).map(visitDetails),
  }));
  if (pets.length) {
    const ids = pets.map(pet => pet.id).join(',');
    try {
      const items = await withCircuit(circuits, 'getOwnerDetails', async () => {
        const visits = await fetch(upstream('visits', '/pets/visits', '?petId=' + ids), { signal: timeoutSignal() });
        if (!visits.ok) {
          await visits.body?.cancel();
          throw new Error('Visits service returned ' + visits.status);
        }
        const payload = await visits.json();
        if (!Array.isArray(payload.items)) throw new Error('Invalid visits response');
        return payload.items;
      });
      for (const pet of pets) {
        pet.visits.push(...items.filter(visit => visit.petId === pet.id).map(visitDetails));
      }
    } catch {
      // Keep customer details available during a visits outage.
    }
  }
  return res.json({ ...fields(owner, ['id', 'firstName', 'lastName', 'address', 'city', 'telephone']), pets });
}

class GatewayController {
  circuits = new Map();

  async owner(request, response) {
    if (!['GET', 'HEAD'].includes(request.method)) {
      return response.set('Allow', 'GET, HEAD').status(405).end();
    }
    const value = request.params.id;
    const id = Number(value);
    if (!/^[+-]?\d+$/.test(value) || id < -2147483648 || id > 2147483647) {
      return response.status(400).end();
    }
    try {
      return await ownerDetails(this.circuits, response, id);
    } catch {
      return response.status(502).end();
    }
  }

  fallback(request, response) {
    if (request.method !== 'POST') return response.set('Allow', 'POST').status(405).end();
    return response.status(503).type('text/plain').send(fallbackMessage);
  }

  async forward(request, response) {
    const url = new URL(request.originalUrl, 'http://gateway');
    const route = /^\/api\/([^/]+)(\/.*)?$/.exec(url.pathname);
    if (!route || !services.has(route[1])) return response.status(404).end();
    const service = services.get(route[1]);
    const forward = () => proxy(request, response, upstream(service, route[2] || '/', url.search));
    try {
      await withCircuit(this.circuits, 'defaultCircuitBreaker', () => service === 'genai'
        ? withCircuit(this.circuits, 'genaiCircuitBreaker', forward)
        : forward());
    } catch {
      if (response.headersSent || response.destroyed) return response.destroy();
      if (request.method === 'POST') return this.fallback(request, response);
      return response.status(502).end();
    }
  }
}

Controller()(GatewayController);
for (const [method, path] of [
  ['owner', 'api/gateway/owners/:id'],
  ['fallback', 'fallback'],
  ['forward', 'api/{*segments}'],
]) {
  const controller = GatewayController.prototype;
  Req()(controller, method, 0);
  Res()(controller, method, 1);
  All(path)(controller, method, Object.getOwnPropertyDescriptor(controller, method));
}

class GatewayModule {}
Module({ controllers: [GatewayController] })(GatewayModule);

export async function createGateway() {
  const app = await NestFactory.create(GatewayModule, { bodyParser: false, logger: false });
  instrument(app, 'api-gateway');
  app.useStaticAssets(resolve('dist/public'));
  await app.init();
  return app;
}
