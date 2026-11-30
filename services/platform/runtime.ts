import 'reflect-metadata';
import { Global, Module, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import fastify from 'fastify';
import { Pool } from 'pg';
import { Backend, config } from './config';
import { instrument, propagateFetch } from './telemetry';

export async function createRuntime(name: Backend, serviceModule: Type<unknown>) {
  const settings = config(name);
  const pool = settings.databaseUrl ? new Pool({ connectionString: settings.databaseUrl,
    connectionTimeoutMillis: 3000, max: 10 }) : undefined;
  pool?.on('error', () => console.error('Idle database connection closed'));
  @Global()
  @Module({providers: pool ? [{provide:'DB', useValue:pool}] : [], exports: pool ? ['DB'] : []})
  class DatabaseModule {}
  @Module({imports:[DatabaseModule, serviceModule]})
  class RootModule {}
  const adapter = new FastifyAdapter({bodyLimit: 1_048_576});
  const app = await NestFactory.create<NestFastifyApplication>(RootModule, adapter, {logger:false, abortOnError:false});
  const http = adapter.getInstance();
  const metrics = instrument(http, name, process.env.ZIPKIN_ENDPOINT);
  if (name === 'admin') http.addHook('onSend', async (_req, reply) => {
    if (reply.statusCode === 401) reply.header('www-authenticate','Basic realm="Petclinic administration"');
  });
  const management = fastify();
  management.get('/actuator/health', async (_req, reply) => {
    try {
      if (pool) await pool.query('SELECT 1 FROM ' + ({customers:'customers.owners', visits:'visits.visits', vets:'vets.vets'} as Record<string,string>)[name] + ' LIMIT 0');
      return {status:'UP'};
    } catch { return reply.code(503).send({status:'DOWN'}); }
  });
  management.get('/actuator/prometheus', async (_req, reply) => reply.type('text/plain; version=0.0.4').send(await metrics()));
  const restore = propagateFetch();
  try {
    await app.init();
    await management.ready();
  } catch (err) {
    await close();
    throw err;
  }
  async function close() {
    restore();
    await Promise.allSettled([management.close(),app.close()]);
    if (pool) await pool.end();
  }
  return {app, management, settings, close};
}
