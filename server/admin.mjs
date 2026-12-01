import 'reflect-metadata';
import { Controller, Get, Inject, Module, NotFoundException, Param, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { dashboard } from './admin-page.mjs';
import { instrument, services, serviceUrl, timeoutMs, validateServiceConfig } from './platform.mjs';

const names = { gateway: 'API gateway', customers: 'Customers', visits: 'Visits', vets: 'Veterinarians', genai: 'GenAI', admin: 'Admin' };

async function inspectService(id, { origins, fetchImpl, timeout }) {
  const url = origins[id];
  const started = performance.now();
  let status = 'OFFLINE';
  const healthUrl = url + '/actuator/health';
  try {
    const response = await fetchImpl(healthUrl, { signal: AbortSignal.timeout(timeout), redirect: 'error' });
    if (response.ok) {
      const health = await response.json();
      status = ['UP', 'DOWN', 'OUT_OF_SERVICE'].includes(health?.status) ? health.status : 'UNKNOWN';
    } else {
      await response.body?.cancel();
      status = 'DOWN';
    }
  } catch {
    // Includes resolution failures, refused connections, and expired probes.
  }
  return {
    id, registration: { name: names[id], serviceUrl: url, healthUrl, managementUrl: url + '/actuator' },
    statusInfo: { status, timestamp: new Date().toISOString() }, responseTimeMs: Math.round(performance.now() - started),
  };
}

class AdminController {
  constructor(config) { this.config = config; }
  instances() { return Promise.all(services.map(service => inspectService(service, this.config))); }
  instance(id) {
    if (!services.includes(id)) throw new NotFoundException('Unknown service');
    return inspectService(id, this.config);
  }
  async console(res) {
    res.set('Cache-Control', 'no-store').type('html').send(dashboard(await this.instances()));
  }
}
Controller()(AdminController);
Inject('admin-config')(AdminController, undefined, 0);
for (const [name, path] of [['console', '/'], ['instances', '/instances'], ['instance', '/instances/:id']]) {
  const prototype = AdminController.prototype;
  Get(path)(prototype, name, Object.getOwnPropertyDescriptor(prototype, name));
}
Res()(AdminController.prototype, 'console', 0);
Param('id')(AdminController.prototype, 'instance', 0);

export async function createAdmin({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  validateServiceConfig('admin', env);
  const config = {
    origins: Object.fromEntries(services.map(service => [service, serviceUrl(service, env)])),
    fetchImpl, timeout: timeoutMs(env, 'ADMIN_TIMEOUT_MS', 2000),
  };
  class AdminModule {}
  Module({ controllers: [AdminController], providers: [{ provide: 'admin-config', useValue: config }] })(AdminModule);
  const app = await NestFactory.create(AdminModule, { logger: false, abortOnError: false });
  instrument(app, 'admin', undefined, env);
  return app.init();
}
