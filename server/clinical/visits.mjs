import { BadRequestException, Controller, Get, Inject, InternalServerErrorException, Post } from '@nestjs/common';
import { body, dateField, integer, route, stringField } from './http.mjs';

export class VisitsController {
  constructor(db) {
    this.db = db;
  }

  async forPets(ids) {
    if (!ids.length) return [];
    const slots = ids.map(() => '?').join(', ');
    const rows = await this.db.query(
      'SELECT id, pet_id, visit_date, description FROM visits WHERE pet_id IN (' + slots + ') ORDER BY id', ids);
    return rows.map(row => ({ id: row.id, petId: row.pet_id, date: row.visit_date, description: row.description }));
  }

  list(req) {
    return this.forPets([integer(req.params.petId, 'petId', 1)]);
  }

  async batch(req) {
    const values = req.query.petId;
    if (values == null) throw new BadRequestException('petId query parameter is required');
    const parts = Array.isArray(values) ? values : values === '' ? [] : values.split(',');
    const ids = parts.map(id => integer(id.trim(), 'petId'));
    return { items: await this.forPets(ids) };
  }

  async create(req) {
    const petId = integer(req.params.petId, 'petId', 1);
    const input = body(req);
    const id = input.id == null ? null : integer(input.id, 'id');
    if (input.petId != null) integer(input.petId, 'petId');
    const description = stringField(input.description, 'description');
    if (description != null && description.length > 8192) {
      throw new BadRequestException('description must have at most 8192 characters');
    }
    const date = input.date === undefined ? new Date().toISOString().slice(0, 10) : dateField(input.date, 'date');
    const values = [petId, date, description];
    if (id == null) {
      const result = await this.db.execute('INSERT INTO visits (pet_id, visit_date, description) VALUES (?, ?, ?)', values);
      return { id: result.insertId, petId, date, description };
    }

    // VisitResource passes the entity through repository.save(), which merges
    // an existing identity. An unknown supplied identity is a stale entity.
    const result = await this.db.execute('UPDATE visits SET pet_id = ?, visit_date = ?, description = ? WHERE id = ?', [...values, id]);
    if (result.affectedRows === 0 && !(await this.db.query('SELECT id FROM visits WHERE id = ?', [id])).length) {
      throw new InternalServerErrorException('Visit is no longer present');
    }
    return { id, petId, date, description };
  }
}

Controller()(VisitsController);
Inject('clinical-db')(VisitsController, undefined, 0);
route(VisitsController, 'create', Post('owners/:ownerId/pets/:petId/visits'));
route(VisitsController, 'list', Get('owners/:ownerId/pets/:petId/visits'));
route(VisitsController, 'batch', Get('pets/visits'));
