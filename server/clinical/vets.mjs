import { Controller, Get, Inject } from '@nestjs/common';
import { route } from './http.mjs';

export function cacheDuration(env) {
  const profile = env.NODE_ENV ?? 'production';
  const seconds = env.VETS_CACHE_TTL_SECONDS ?? (profile === 'production' ? '60' : '0');
  if (!/^\d+$/.test(seconds) || !Number.isSafeInteger(Number(seconds) * 1000)) {
    throw new Error('VETS_CACHE_TTL_SECONDS must be a nonnegative integer');
  }
  return Number(seconds) * 1000;
}

export class VetsController {
  constructor(db, duration) {
    this.db = db;
    this.duration = duration;
    this.expiresAt = 0;
  }

  async load() {
    const rows = await this.db.query(`SELECT v.id, v.first_name, v.last_name, s.id AS specialty_id, s.name AS specialty_name
      FROM vets v LEFT JOIN vet_specialties vs ON v.id = vs.vet_id
      LEFT JOIN specialties s ON s.id = vs.specialty_id ORDER BY v.id, LOWER(s.name), s.id`);
    const vets = new Map();
    for (const row of rows) {
      if (!vets.has(row.id)) {
        vets.set(row.id, { id: row.id, firstName: row.first_name, lastName: row.last_name, specialties: [], nrOfSpecialties: 0 });
      }
      const vet = vets.get(row.id);
      if (row.specialty_id != null && !vet.specialties.some(s => s.id === row.specialty_id)) {
        vet.specialties.push({ id: row.specialty_id, name: row.specialty_name });
        vet.nrOfSpecialties++;
      }
    }
    return [...vets.values()];
  }

  list() {
    if (this.duration === 0) return this.load();
    if (Date.now() < this.expiresAt) return this.cached;
    if (!this.pending) {
      this.pending = this.load().then(values => {
        this.cached = values;
        this.expiresAt = Date.now() + this.duration;
        return values;
      }).finally(() => { this.pending = undefined; });
    }
    return this.pending;
  }
}

Controller()(VetsController);
Inject('clinical-db')(VetsController, undefined, 0);
Inject('cache-duration')(VetsController, undefined, 1);
route(VetsController, 'list', Get('vets'));
