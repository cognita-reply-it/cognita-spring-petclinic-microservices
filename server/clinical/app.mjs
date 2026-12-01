import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { instrument, listenAddress } from '../platform.mjs';
import { CustomersController } from './customers.mjs';
import { VisitsController } from './visits.mjs';
import { VetsController, cacheDuration } from './vets.mjs';

const controllers = { customers: CustomersController, visits: VisitsController, vets: VetsController };
const readinessTables = { customers: 'owners', visits: 'visits', vets: 'vets' };

export async function createClinical(service, db) {
  try {
    if (!Object.hasOwn(controllers, service)) throw new Error('Unknown clinical service');
    const providers = [
      { provide: 'clinical-db', useValue: db },
      { provide: 'database-lifecycle', useValue: { onApplicationShutdown: () => db.close() } },
    ];
    if (service === 'vets') providers.push({ provide: 'cache-duration', useValue: cacheDuration(process.env) });
    class ClinicalModule {}
    Module({ controllers: [controllers[service]], providers })(ClinicalModule);
    const app = await NestFactory.create(ClinicalModule, { logger: false, abortOnError: false });
    instrument(app, service, () => db.query('SELECT id FROM ' + readinessTables[service] + ' WHERE 1 = 0'));
    return await app.init();
  } catch (error) {
    await db.close();
    throw error;
  }
}

export async function startClinical(service) {
  const address = listenAddress(service);
  const { openDatabase } = await import('../data/database.mjs');
  const app = await createClinical(service, await openDatabase(service));
  app.enableShutdownHooks();
  try {
    await app.listen(...address);
  } catch (error) {
    await app.close();
    throw error;
  }
}
